// Stock (docs/design/offers.md §3, §5): every change to an offer's counts with its movement row
// (O3) and the low-stock step (O7), and the reservations checkout (R1-13) makes, releases and
// sells under the offer's row lock, so available stock never goes below zero (O2, O6). Each
// change also moves the offer's stock clock (§3.1, TD-08a): a count sets when it was observed, a
// movement of on hand when it happened; the seller's reasoned adjustments are made here.
import { OfferLowStockV1 } from '@platform/contracts';
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, asc, desc, eq, lte } from 'drizzle-orm';
import { lowStockStep, RESERVATION, type MovementKind, type MovementSource } from './offer-rules';
import {
  adjustmentProblem,
  belowReserved,
  countClock,
  isStaleCount,
  movedAt,
  observedWhen,
  onHandAfter,
  stockBound,
  type Adjustment,
  type CountSource,
} from './stock-rules';
import {
  commercePriceItems,
  commerceStockMovements,
  commerceStockReservations,
  onSale,
  type Movement,
  type Offer,
  type Reservation,
} from './schema';
import { offerChanges, hasStock } from './offer-events';
import type { CommercePorts } from './ports';
import { orderStore, type Actor } from './store';
import type { SettingsReader } from '../settings';
import { TRANSFER_HOLD_CEILING_MINUTES } from './checkout-transfer-rules';
import { LINE_QUANTITY, STOCK_HOLD_DEFAULT, STOCK_HOLD_MAX } from './settings';

export interface ReserveInput {
  offerId: string;
  quantity: number;
  /** The caller's key, such as a checkout line: the same key returns the same reservation. */
  ref: string;
  holdMinutes?: number | undefined;
  /** An accepted bid's line (rfqs.md Q6): the offer's minimum and maximum do not apply. */
  anyQuantity?: boolean | undefined;
  /**
   * A checkout paid by bank transfer (material-bank-transfer.md T4): it may hold up to its own
   * ceiling (`TRANSFER_HOLD_CEILING_MINUTES`) instead of `commerce.stock.hold_max_minutes`.
   */
  transfer?: boolean | undefined;
}

export interface StockChange {
  kind: MovementKind;
  source: MovementSource;
  onHandDelta: number;
  reservedDelta: number;
  reservationId?: string | undefined;
  /** The POS's bill or return line (seller-pos.md P4). */
  ref?: string | undefined;
  /** §3.1: when its source saw it (a count's observation, a counter sale's bill time). */
  observedAt?: Date | undefined;
  /** §3.1: why a reasoned adjustment was made. */
  reason?: string | undefined;
  /** §3.1: set for a count: the change sets on hand, and the offer's clock from this source. */
  count?: CountSource | undefined;
}

/** A counter sale's or return's line (seller-pos.md P4, P8): the offer, units and its line ref. */
export interface CounterMove {
  offerId: string;
  quantity: number;
  ref: string;
  /** When the counter billed it (a sale's bill time); now when left out. */
  at?: Date | undefined;
}

/** A count kept out for being older than what the offer knew (§3.1): recorded, not applied. */
export interface SupersededCount {
  kind: 'set' | 'counted';
  source: MovementSource;
  proposed: number;
  observedAt: Date;
  reason?: string | undefined;
}

/** What a reasoned adjustment did: `applied`, or `stale_ignored` for a count older than ours. */
export interface AdjustOutcome {
  offer: Offer;
  movement: Movement;
  outcome: 'applied' | 'stale_ignored';
}

const SWEEP_BATCH = 100;
const MOVEMENTS_SHOWN = 200;
const REF = /^[A-Za-z0-9:_.-]{1,200}$/;

const offerNotFound = () => new AppError('NOT_FOUND', 404, 'No such offer.');
const refTaken = () =>
  new AppError('RESERVATION_REF_TAKEN', 409, 'This reference holds other stock; use a new one.');
const isUniqueViolation = (error: unknown) =>
  ((error as { cause?: { code?: string } }).cause ?? (error as { code?: string })).code === '23505';

export function createStock(deps: {
  db: Db;
  clock: Clock;
  ports: CommercePorts;
  settings: SettingsReader;
}) {
  const { db, clock } = deps;
  const changed = offerChanges(deps);
  const { audit, publish } = orderStore(db, clock);

  async function lockOffer(tx: Tx, offerId: string): Promise<Offer> {
    const [row] = await tx
      .select()
      .from(commercePriceItems)
      .where(eq(commercePriceItems.id, offerId))
      .for('update');
    if (!row) throw offerNotFound();
    return row;
  }

  async function byRef(exec: Db | Tx, ref: string): Promise<Reservation | undefined> {
    const [row] = await exec
      .select()
      .from(commerceStockReservations)
      .where(eq(commerceStockReservations.ref, ref));
    return row;
  }

  /** A replay with the same key returns the first reservation; other terms are refused. */
  function replay(existing: Reservation, input: ReserveInput): Reservation {
    if (existing.offerId !== input.offerId || existing.quantity !== input.quantity)
      throw refTaken();
    return existing;
  }

  /** O7: the alert once at or below the threshold, cleared above it; the event goes with it. */
  async function lowStock(tx: Tx, offer: Offer, actor: Actor | null): Promise<Offer> {
    const step = lowStockStep(offer);
    if (!step) return offer;
    const [row] = await tx
      .update(commercePriceItems)
      .set({ lowStockAlertedAt: step === 'alert' ? clock.now() : null })
      .where(eq(commercePriceItems.id, offer.id))
      .returning();
    if (step === 'alert') {
      await publish(tx, OfferLowStockV1, {
        offerId: offer.id,
        sellerOrgId: offer.sellerOrgId,
        variantId: offer.variantId,
        locationId: offer.locationId,
      });
      await audit(
        tx,
        actor,
        'commerce.offer.low_stock',
        { type: 'offer', id: offer.id },
        { onHand: offer.stockOnHand, threshold: offer.lowStockThreshold },
      );
    }
    return row!;
  }

  /**
   * O3: the movement row for a change already made to `after`'s counts. A change that moved
   * nothing writes none, unless it is a reasoned adjustment (a count that matched is still a
   * count, §3.1).
   */
  async function record(
    tx: Tx,
    after: Offer,
    change: StockChange,
    actor: Actor | null,
  ): Promise<Movement | undefined> {
    if (change.onHandDelta === 0 && change.reservedDelta === 0 && change.reason === undefined) {
      return undefined;
    }
    const [row] = await tx
      .insert(commerceStockMovements)
      .values({
        id: newId('smv'),
        offerId: after.id,
        kind: change.kind,
        onHandDelta: change.onHandDelta,
        reservedDelta: change.reservedDelta,
        onHandAfter: after.stockOnHand,
        reservedAfter: after.stockReserved,
        reservationId: change.reservationId ?? null,
        source: change.source,
        ref: change.ref ?? null,
        actorType: actor?.type ?? null,
        actorId: actor?.id ?? null,
        reason: change.reason ?? null,
        observedAt: change.observedAt ?? null,
        createdAt: clock.now(),
      })
      .returning();
    return row;
  }

  /**
   * §3.1: a count observed before what the locked offer knows, recorded as a movement of nothing
   * with the count it carried, when it was seen and the newer time it lost to.
   */
  async function supersede(
    tx: Tx,
    offer: Offer,
    count: SupersededCount,
    actor: Actor | null,
  ): Promise<Movement> {
    const [row] = await tx
      .insert(commerceStockMovements)
      .values({
        id: newId('smv'),
        offerId: offer.id,
        kind: count.kind,
        onHandDelta: 0,
        reservedDelta: 0,
        onHandAfter: offer.stockOnHand,
        reservedAfter: offer.stockReserved,
        source: count.source,
        actorType: actor?.type ?? null,
        actorId: actor?.id ?? null,
        reason: count.reason ?? null,
        observedAt: count.observedAt,
        supersededAt: stockBound(offer),
        proposedOnHand: count.proposed,
        createdAt: clock.now(),
      })
      .returning();
    // Audited like a price kept out; a reason stays on the movement (it is free text).
    await audit(
      tx,
      actor,
      'commerce.stock.count_superseded',
      { type: 'offer', id: offer.id },
      {
        movementId: row!.id,
        source: count.source,
        proposedOnHand: count.proposed,
        onHand: offer.stockOnHand,
        observedAt: count.observedAt.toISOString(),
        newerAt: row!.supersededAt?.toISOString() ?? null,
      },
    );
    return row!;
  }

  /**
   * §3.1: the stock clock after a change: a count sets when it was observed and by which source;
   * any other change of on hand moves `stock_moved_at` (never back); a hold or a release moves
   * neither, since on hand is as it was.
   */
  function clockAfter(offer: Offer, change: StockChange, now: Date) {
    if (change.count) return countClock(change.count, change.observedAt ?? now, now);
    if (change.onHandDelta === 0) return {};
    return { stockMovedAt: movedAt(offer, change.observedAt ?? now, now) };
  }

  /** Moves a locked offer's counts by `change`, with its movement row. */
  async function move(
    tx: Tx,
    offer: Offer,
    change: StockChange,
    actor: Actor | null,
  ): Promise<Offer> {
    return (await moveWith(tx, offer, change, actor)).offer;
  }

  /** `move`, answering the movement row too (undefined when nothing moved). */
  async function moveWith(
    tx: Tx,
    offer: Offer,
    change: StockChange,
    actor: Actor | null,
  ): Promise<{ offer: Offer; movement: Movement | undefined }> {
    const now = clock.now();
    const [row] = await tx
      .update(commercePriceItems)
      .set({
        stockOnHand: offer.stockOnHand + change.onHandDelta,
        stockReserved: offer.stockReserved + change.reservedDelta,
        ...clockAfter(offer, change, now),
        updatedAt: now,
      })
      .where(eq(commercePriceItems.id, offer.id))
      .returning();
    const movement = await record(tx, row!, change, actor);
    // Search lists whether a product is in stock (storefront-gaps.md §3).
    if (hasStock(offer) !== hasStock(row!)) await changed(tx, [row!.variantId]);
    return { offer: row!, movement };
  }

  /** Locks the reservation's offer, then the reservation (always in that order). */
  async function lockBoth(tx: Tx, ref: string) {
    const found = await byRef(tx, ref);
    if (!found) throw new AppError('NOT_FOUND', 404, 'No such reservation.');
    const offer = await lockOffer(tx, found.offerId);
    const [reservation] = await tx
      .select()
      .from(commerceStockReservations)
      .where(eq(commerceStockReservations.id, found.id))
      .for('update');
    return { offer, reservation: reservation! };
  }

  async function finish(
    tx: Tx,
    reservation: Reservation,
    to: 'released' | 'sold',
  ): Promise<Reservation> {
    RESERVATION.assert(reservation.status, to);
    const [row] = await tx
      .update(commerceStockReservations)
      .set({ status: to, updatedAt: clock.now() })
      .where(eq(commerceStockReservations.id, reservation.id))
      .returning();
    return row!;
  }

  /** §3: held stock back to available, in the caller's transaction; a repeat is a no-op. */
  async function releaseIn(
    tx: Tx,
    ref: string,
    actor: Actor | null,
    source: MovementSource = 'checkout',
  ): Promise<Reservation> {
    const { offer, reservation } = await lockBoth(tx, ref);
    if (reservation.status === 'released') return reservation;
    if (reservation.status === 'sold') {
      throw new AppError('RESERVATION_SOLD', 409, 'This stock was sold; it cannot be released.');
    }
    const row = await finish(tx, reservation, 'released');
    if (reservation.counted) {
      await move(
        tx,
        offer,
        {
          kind: 'released',
          source,
          onHandDelta: 0,
          reservedDelta: -reservation.quantity,
          reservationId: reservation.id,
        },
        actor,
      );
    }
    return row;
  }

  const release = (ref: string, actor: Actor | null, source: MovementSource = 'checkout') =>
    db.transaction((tx) => releaseIn(tx, ref, actor, source));

  /** §3: the order was paid, in the caller's transaction: held units leave on hand and reserved. */
  async function sellIn(tx: Tx, ref: string, actor: Actor | null): Promise<Reservation> {
    const { offer, reservation } = await lockBoth(tx, ref);
    if (reservation.status === 'sold') return reservation;
    if (reservation.status === 'released') {
      throw new AppError('RESERVATION_RELEASED', 409, 'This hold was released; reserve again.');
    }
    const row = await finish(tx, reservation, 'sold');
    if (reservation.counted) {
      const after = await move(
        tx,
        offer,
        {
          kind: 'sold',
          source: 'checkout',
          onHandDelta: -reservation.quantity,
          reservedDelta: -reservation.quantity,
          reservationId: reservation.id,
        },
        actor,
      );
      await lowStock(tx, after, actor);
    }
    return row;
  }

  /**
   * TD-07 (marketplace-orders.md §11): a hold that lapsed before its payment's event, taken again
   * and sold in the caller's transaction, under the offer's row lock: only while the offer is on
   * sale and its available stock covers the units, so stock promised to another checkout since is
   * never sold twice (O2). A hold still held is sold as `sellIn` does; a repeat is a no-op.
   */
  async function retakeIn(tx: Tx, ref: string, actor: Actor | null): Promise<Reservation> {
    const { offer, reservation } = await lockBoth(tx, ref);
    if (reservation.status === 'sold') return reservation;
    if (reservation.status === 'held') return sellIn(tx, ref, actor);
    if (!onSale(offer)) throw new AppError('OFFER_WITHDRAWN', 409, 'This offer is withdrawn.');
    const available = offer.stockOnHand - offer.stockReserved;
    if (offer.stockTracked && available < reservation.quantity) {
      throw new AppError('OUT_OF_STOCK', 409, `Only ${available} available.`, { available });
    }
    RESERVATION.assert(reservation.status, 'held');
    RESERVATION.assert('held', 'sold');
    const [row] = await tx
      .update(commerceStockReservations)
      // Counted as the offer is tracked now: a cancellation restocks only what was counted.
      .set({ status: 'sold', counted: offer.stockTracked, updatedAt: clock.now() })
      .where(eq(commerceStockReservations.id, reservation.id))
      .returning();
    if (offer.stockTracked) {
      // The two movements a checkout's stock makes, so the offer's history reads the same.
      const held = await move(
        tx,
        offer,
        {
          kind: 'reserved',
          source: 'checkout',
          onHandDelta: 0,
          reservedDelta: reservation.quantity,
          reservationId: reservation.id,
        },
        actor,
      );
      const after = await move(
        tx,
        held,
        {
          kind: 'sold',
          source: 'checkout',
          onHandDelta: -reservation.quantity,
          reservedDelta: -reservation.quantity,
          reservationId: reservation.id,
        },
        actor,
      );
      await lowStock(tx, after, actor);
    }
    return row!;
  }

  /** A counter's on-hand change with its movement and the low-stock step (O3, O7). */
  async function counterMove(
    tx: Tx,
    offer: Offer,
    change: Pick<StockChange, 'onHandDelta' | 'ref' | 'observedAt'> & {
      kind: 'sold' | 'restocked';
      source: 'pos' | 'pos_return';
    },
    actor: Actor | null,
  ): Promise<Offer> {
    const after = await move(tx, offer, { ...change, reservedDelta: 0 }, actor);
    return lowStock(tx, after, actor);
  }

  /**
   * §3.1: a count that is older than what the locked offer knows, recorded and not applied;
   * undefined when it is not stale (or the adjustment is not a count).
   */
  async function staleCount(
    tx: Tx,
    offer: Offer,
    input: Adjustment,
    observedAt: Date,
    actor: Actor,
  ): Promise<AdjustOutcome | undefined> {
    if (input.kind !== 'counted' || !isStaleCount(offer, observedAt)) return undefined;
    const movement = await supersede(
      tx,
      offer,
      {
        kind: 'counted',
        source: 'edit',
        proposed: input.quantity,
        observedAt,
        reason: input.reason.trim(),
      },
      actor,
    );
    return { offer, movement, outcome: 'stale_ignored' };
  }

  /**
   * §3.1: a reasoned adjustment of a locked offer: units received or damaged move on hand from
   * the count (and confirm nothing); a count sets it and its clock, unless it was taken before
   * what the offer knows, when it is recorded and not applied. Never below what checkouts hold.
   */
  async function adjustLocked(
    tx: Tx,
    offer: Offer,
    input: Adjustment,
    actor: Actor,
  ): Promise<AdjustOutcome> {
    const refused = adjustmentProblem(offer, input);
    if (refused) throw new AppError(refused.code, refused.status, refused.message);
    const observedAt = observedWhen(input.observedAt, clock.now());
    const stale = await staleCount(tx, offer, input, observedAt, actor);
    if (stale) return stale;
    const after = onHandAfter(offer.stockOnHand, input);
    const short = belowReserved(offer.stockReserved, after);
    if (short) throw new AppError(short.code, short.status, short.message);
    const reason = input.reason.trim();
    const change: StockChange = {
      kind: input.kind,
      source: 'edit',
      onHandDelta: after - offer.stockOnHand,
      reservedDelta: 0,
      reason,
      ...(input.kind === 'counted' ? { count: 'edit' as const, observedAt } : {}),
    };
    // An adjustment always has its reason, so its movement is always written.
    const moved = await moveWith(tx, offer, change, actor);
    const done = await lowStock(tx, moved.offer, actor);
    // The reason is free text, so it stays on the movement and the audit row points to it.
    await audit(
      tx,
      actor,
      'commerce.stock.adjusted',
      { type: 'offer', id: offer.id },
      {
        movementId: moved.movement!.id,
        kind: input.kind,
        quantity: input.quantity,
        before: offer.stockOnHand,
        after,
      },
    );
    return { offer: done, movement: moved.movement!, outcome: 'applied' };
  }

  return {
    lockOffer,
    move,
    record,
    supersede,
    lowStock,
    releaseIn,
    sellIn,
    retakeIn,

    /** Whether a reservation exists for this reference, and its state. */
    byRef: (ref: string, exec: Db | Tx = db) => byRef(exec, ref),

    /**
     * Sold units back on hand (marketplace-orders.md M6): an order cancelled before its goods
     * left. The caller's state change makes it happen once; an untracked offer counts nothing.
     */
    async restock(tx: Tx, ref: string, actor: Actor | null): Promise<void> {
      const found = await byRef(tx, ref);
      if (!found || found.status !== 'sold' || !found.counted) return;
      const offer = await lockOffer(tx, found.offerId);
      // An offer no longer tracked has no counts to put them back into.
      if (!offer.stockTracked) return;
      // A sale's units go back once: a second caller (two warranty-undo runs racing) finds the
      // first's movement under the offer's lock and puts nothing back.
      const [done] = await tx
        .select({ id: commerceStockMovements.id })
        .from(commerceStockMovements)
        .where(
          and(
            eq(commerceStockMovements.reservationId, found.id),
            eq(commerceStockMovements.kind, 'restocked'),
          ),
        )
        .limit(1);
      if (done) return;
      const after = await move(
        tx,
        offer,
        {
          kind: 'restocked',
          source: 'cancellation',
          onHandDelta: found.quantity,
          reservedDelta: 0,
          reservationId: found.id,
        },
        actor,
      );
      await lowStock(tx, after, actor);
    },

    /**
     * A counter sale (seller-pos.md P4), in the POS's transaction: the units leave on hand under
     * the offer's row lock, never below what checkouts hold (O2); what the books did not have is
     * returned as `shortBy` for the bill to flag. An untracked offer moves nothing.
     */
    async counterSaleIn(tx: Tx, line: CounterMove, actor: Actor | null) {
      const offer = await lockOffer(tx, line.offerId);
      if (!offer.stockTracked) return { offer, shortBy: 0 };
      const taken = Math.min(line.quantity, offer.stockOnHand - offer.stockReserved);
      const shortBy = line.quantity - taken;
      if (taken === 0) return { offer, shortBy };
      // §3.1: the bill's time is when those units left; a count seen before it is older.
      const after = await counterMove(
        tx,
        offer,
        { kind: 'sold', source: 'pos', onHandDelta: -taken, ref: line.ref, observedAt: line.at },
        actor,
      );
      return { offer: after, shortBy };
    },

    /** Units a counter return puts back on hand (seller-pos.md P8); untracked moves nothing. */
    async counterReturnIn(tx: Tx, line: CounterMove, actor: Actor | null): Promise<void> {
      const offer = await lockOffer(tx, line.offerId);
      if (!offer.stockTracked) return;
      await counterMove(
        tx,
        offer,
        { kind: 'restocked', source: 'pos_return', onHandDelta: line.quantity, ref: line.ref },
        actor,
      );
    },

    /**
     * §3.1: a seller's reasoned adjustment of its own offer, in the caller's transaction (the
     * route's, which keeps an Idempotency-Key's result with it); another seller's is absent.
     */
    async adjustIn(
      tx: Tx,
      sellerOrgId: string,
      offerId: string,
      input: Adjustment,
      actor: Actor,
    ): Promise<AdjustOutcome> {
      // Only the seller's own row is locked: another seller's is absent, and never held.
      const [offer] = await tx
        .select()
        .from(commercePriceItems)
        .where(
          and(eq(commercePriceItems.id, offerId), eq(commercePriceItems.sellerOrgId, sellerOrgId)),
        )
        .for('update');
      if (!offer) throw offerNotFound();
      return adjustLocked(tx, offer, input, actor);
    },

    /**
     * §3: holds stock for a checkout under the offer's row lock (O2). Tracked stock must cover
     * it; untracked stock is always available and is held without counting.
     */
    async reserve(input: ReserveInput, actor: Actor): Promise<Reservation> {
      const maxHold = input.transfer
        ? Math.max(deps.settings.at(STOCK_HOLD_MAX), TRANSFER_HOLD_CEILING_MINUTES)
        : deps.settings.at(STOCK_HOLD_MAX);
      const lineMax = deps.settings.at(LINE_QUANTITY);
      const holdMinutes =
        input.holdMinutes ?? Math.min(deps.settings.at(STOCK_HOLD_DEFAULT), maxHold);
      if (
        !Number.isInteger(input.quantity) ||
        input.quantity < 1 ||
        input.quantity > lineMax ||
        !REF.test(input.ref) ||
        !Number.isInteger(holdMinutes) ||
        holdMinutes < 1 ||
        holdMinutes > maxHold
      ) {
        throw new AppError(
          'RESERVATION_INVALID',
          422,
          `Reserve 1 to ${lineMax} units under a reference, for 1 to ${maxHold} minutes.`,
        );
      }
      const earlier = await byRef(db, input.ref);
      if (earlier) return replay(earlier, input);
      try {
        return await db.transaction(async (tx) => {
          const offer = await lockOffer(tx, input.offerId);
          const again = await byRef(tx, input.ref);
          if (again) return replay(again, input);
          if (!onSale(offer)) {
            throw new AppError('OFFER_WITHDRAWN', 409, 'This offer is withdrawn.');
          }
          const max = offer.maxQuantity ?? lineMax;
          if (!input.anyQuantity && (input.quantity < offer.minQuantity || input.quantity > max)) {
            throw new AppError(
              'QUANTITY_INVALID',
              422,
              `Order ${offer.minQuantity} to ${max} from this offer.`,
            );
          }
          const available = offer.stockOnHand - offer.stockReserved;
          if (offer.stockTracked && available < input.quantity) {
            throw new AppError('OUT_OF_STOCK', 409, `Only ${available} available.`, {
              available,
            });
          }
          const now = clock.now();
          const [row] = await tx
            .insert(commerceStockReservations)
            .values({
              id: newId('rsv'),
              offerId: offer.id,
              ref: input.ref,
              quantity: input.quantity,
              counted: offer.stockTracked,
              status: 'held',
              expiresAt: new Date(now.getTime() + holdMinutes * 60_000),
              createdBy: actor.id,
              createdAt: now,
              updatedAt: now,
            })
            .returning();
          if (offer.stockTracked) {
            await move(
              tx,
              offer,
              {
                kind: 'reserved',
                source: 'checkout',
                onHandDelta: 0,
                reservedDelta: input.quantity,
                reservationId: row!.id,
              },
              actor,
            );
          }
          return row!;
        });
      } catch (error) {
        // The same reference taken at the same moment for another offer.
        if (isUniqueViolation(error)) throw refTaken();
        throw error;
      }
    },

    /** §3: gives held stock back (the checkout was abandoned or failed); a repeat is a no-op. */
    release: (ref: string, actor: Actor | null) => release(ref, actor),

    /** §3: the order was paid: the held units leave on hand and reserved together. */
    sell: (ref: string, actor: Actor | null): Promise<Reservation> =>
      db.transaction((tx) => sellIn(tx, ref, actor)),

    /** The sweep: holds past their time are released (O6). */
    async releaseExpired(): Promise<number> {
      const due = await db
        .select()
        .from(commerceStockReservations)
        .where(
          and(
            eq(commerceStockReservations.status, 'held'),
            lte(commerceStockReservations.expiresAt, clock.now()),
          ),
        )
        .orderBy(asc(commerceStockReservations.expiresAt))
        .limit(SWEEP_BATCH);
      let released = 0;
      for (const reservation of due) {
        try {
          await release(reservation.ref, null, 'expiry');
          released += 1;
        } catch {
          // Sold meanwhile, or the next sweep tries again.
        }
      }
      return released;
    },

    /** The latest movements of an offer, newest first. */
    movements: (offerId: string): Promise<Movement[]> =>
      db
        .select()
        .from(commerceStockMovements)
        .where(eq(commerceStockMovements.offerId, offerId))
        .orderBy(desc(commerceStockMovements.createdAt), desc(commerceStockMovements.id))
        .limit(MOVEMENTS_SHOWN),
  };
}

export type Stock = ReturnType<typeof createStock>;
