// Buyer-chosen transport (docs/design/buyer-transport.md; TD-30): a seller's transport card,
// versioned and kept by its own members; the ways a carded seller's consignment may come, worked
// out with Logistics' quote, TD-19's checks and the seller's rates; the way chosen, kept with each
// seller order at placement; what the queue and the dispatch check read of it; and a buyer's ask to
// change it, which only the seller agrees to or declines.
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, asc, count, eq, inArray } from 'drizzle-orm';
import {
  addWorkingDays,
  capacitiesOf,
  VEHICLE_CAPACITIES,
  type Load,
  type WorkingCalendar,
} from '../logistics';
import { FREIGHT_SAC } from '../pricing';
import type { SettingsReader } from '../settings';
import type { SiteFacts } from './fulfilment-rules';
import type { CommercePorts } from './ports';
import type { MaterialsOrder } from './schema';
import { commerceSharedTripStops } from './schema-shared-transport';
import { commerceOrderDispatches } from './schema-receiving';
import {
  commerceOrderTransport,
  commerceTransportCards,
  commerceTransportChanges,
  type OrderTransport,
  type StoredOption,
  type StoredRates,
  type TransportCardRow,
  type TransportChange,
} from './schema-transport';
import type { Actor, OrderStore } from './store';
import {
  assertChangeAllowed,
  bandOf,
  cardProblems,
  DISTANCE_BANDS,
  transportOptions,
  type BandRates,
  type DistanceBand,
  type OptionInputs,
  type TransportCard,
  type TransportChoice,
  type TransportOption,
  type TruckClass,
} from './transport-rules';
import { CHANGE_ASKS_PER_ORDER, parcelLimits, transportChoiceOn } from './transport-settings';
import { COUNTER_CLOSES, COUNTER_OPENS, HAND_PIECE, STAIRS_LENGTH } from './vehicle-settings';

/** T10: a carded consignment's ways, the one priced and a choice not on offer. */
export interface ConsignmentTransport {
  band: DistanceBand;
  options: TransportOption[];
  /** The way it is priced with; null when nothing can bring it (it is then not serviceable). */
  chosen: TransportOption | null;
  /** A way the buyer asked for that is not on offer (the default was taken instead). */
  asked: TransportChoice | null;
}

/** A card with no ways, not in force: what a seller without one reads (version 0). */
export const EMPTY_CARD: TransportCard = {
  active: false,
  courier: false,
  pickup: false,
  ownRates: null,
  trucks: [],
  prepDays: 0,
  windowFrom: 9,
  windowTo: 18,
};

const ratesIn = (stored: StoredRates): BandRates =>
  Object.fromEntries(
    DISTANCE_BANDS.map((b) => [
      b,
      stored[b] === null || stored[b] === undefined ? null : BigInt(stored[b]),
    ]),
  ) as BandRates;
const ratesOut = (rates: BandRates): StoredRates =>
  Object.fromEntries(
    DISTANCE_BANDS.map((b) => [b, rates[b] === null ? null : String(rates[b])]),
  ) as StoredRates;

export const cardOf = (row: TransportCardRow): TransportCard => ({
  active: row.active,
  courier: row.courier,
  pickup: row.pickup,
  ownRates: row.ownRates ? ratesIn(row.ownRates) : null,
  trucks: row.trucks.map((t) => ({ vehicleClass: t.vehicleClass, rates: ratesIn(t.rates) })),
  prepDays: row.prepDays,
  windowFrom: row.windowFrom,
  windowTo: row.windowTo,
});

export const storeOption = (o: TransportOption): StoredOption => ({
  mode: o.mode,
  vehicleClass: o.vehicleClass,
  available: o.available,
  reasons: [...o.reasons],
  freightPaise: o.freightPaise === null ? null : String(o.freightPaise),
  gstPaise: o.gstPaise === null ? null : String(o.gstPaise),
  totalPaise: o.totalPaise === null ? null : String(o.totalPaise),
  earliestDate: o.earliestDate,
  windowFrom: o.windowFrom,
  windowTo: o.windowTo,
  check: o.check,
});

export const optionOf = (o: StoredOption): TransportOption => ({
  ...o,
  reasons: o.reasons as TransportOption['reasons'],
  freightPaise: o.freightPaise === null ? null : BigInt(o.freightPaise),
  gstPaise: o.gstPaise === null ? null : BigInt(o.gstPaise),
  totalPaise: o.totalPaise === null ? null : BigInt(o.totalPaise),
});

/** What one placed order's way is, with its asks. */
export interface OrderTransportView {
  transport: OrderTransport;
  changes: TransportChange[];
}

const cardChanged = (version: number) =>
  new AppError(
    'CARD_CHANGED',
    409,
    'Your transport options changed since you read them; read them again.',
    {
      version,
    },
  );
const changeNotFound = () => new AppError('NOT_FOUND', 404, 'No such change.');
const decided = () =>
  new AppError('TRANSPORT_CHANGE_DECIDED', 409, 'This change was already decided or withdrawn.');

export function createTransport(deps: {
  db: Db;
  clock: Clock;
  settings: SettingsReader;
  store: OrderStore;
  ports: Pick<CommercePorts, 'gstRateBps'>;
  /** TD-19 V3: a consignment's load from its goods' packed sizes; null when some have none. */
  loadFor: (items: readonly { variantId: string; quantity: number }[]) => Promise<Load | null>;
}) {
  const { db, clock, settings, store } = deps;
  const party = (orgId: string) => `party:${orgId}`;

  async function rowOf(orderId: string, exec: Db | Tx = db): Promise<OrderTransport | undefined> {
    const [row] = await exec
      .select()
      .from(commerceOrderTransport)
      .where(eq(commerceOrderTransport.orderId, orderId))
      .limit(1);
    return row;
  }

  async function changesOf(orderId: string, exec: Db | Tx = db): Promise<TransportChange[]> {
    return exec
      .select()
      .from(commerceTransportChanges)
      .where(eq(commerceTransportChanges.orderId, orderId))
      .orderBy(asc(commerceTransportChanges.askedAt), asc(commerceTransportChanges.id));
  }

  /** Under the order's lock: the order, its way and the change named, else 404. */
  async function lockedChange(tx: Tx, order: MaterialsOrder, changeId: string) {
    const current = await store.lock(tx, order.id);
    const [change] = await tx
      .select()
      .from(commerceTransportChanges)
      .where(
        and(
          eq(commerceTransportChanges.id, changeId),
          eq(commerceTransportChanges.orderId, order.id),
        ),
      )
      .limit(1);
    if (!change) throw changeNotFound();
    return { current, change };
  }

  /** TD-10: parts of the order already sent. */
  async function partsSent(tx: Tx, orderId: string): Promise<number> {
    const [row] = await tx
      .select({ n: count() })
      .from(commerceOrderDispatches)
      .where(eq(commerceOrderDispatches.orderId, orderId));
    return Number(row?.n ?? 0);
  }

  return {
    /** T2: the seller's card and its version; none is the empty card at version 0. */
    async card(sellerOrgId: string): Promise<{ card: TransportCard; version: number }> {
      const [row] = await db
        .select()
        .from(commerceTransportCards)
        .where(eq(commerceTransportCards.sellerOrgId, sellerOrgId))
        .limit(1);
      return row ? { card: cardOf(row), version: row.version } : { card: EMPTY_CARD, version: 0 };
    },

    /** T2: the seller's own card, naming the version read (409 `CARD_CHANGED`). */
    async setCard(
      sellerOrgId: string,
      input: TransportCard & { version: number },
      actor: Actor,
    ): Promise<{ card: TransportCard; version: number }> {
      const { version: read, ...card } = input;
      const problems = cardProblems(card);
      if (problems.length > 0) {
        throw new AppError('CARD_INVALID', 422, 'These transport options cannot be saved.', {
          problems,
        });
      }
      return db.transaction(async (tx) => {
        const now = clock.now();
        const [row] = await tx
          .select()
          .from(commerceTransportCards)
          .where(eq(commerceTransportCards.sellerOrgId, sellerOrgId))
          .for('update');
        const current = row?.version ?? 0;
        if (read !== current) throw cardChanged(current);
        const version = current + 1;
        const values = {
          active: card.active,
          courier: card.courier,
          pickup: card.pickup,
          ownRates: card.ownRates ? ratesOut(card.ownRates) : null,
          trucks: card.trucks.map((t) => ({
            vehicleClass: t.vehicleClass,
            rates: ratesOut(t.rates),
          })),
          prepDays: card.prepDays,
          windowFrom: card.windowFrom,
          windowTo: card.windowTo,
          version,
          updatedBy: actor.id,
          updatedAt: now,
        };
        // Two first saves at once: the second finds the first's row and is refused.
        const written = row
          ? await tx
              .update(commerceTransportCards)
              .set(values)
              .where(
                and(
                  eq(commerceTransportCards.sellerOrgId, sellerOrgId),
                  eq(commerceTransportCards.version, current),
                ),
              )
              .returning()
          : await tx
              .insert(commerceTransportCards)
              .values({ sellerOrgId, ...values, createdAt: now })
              .onConflictDoNothing()
              .returning();
        if (written.length === 0) throw cardChanged(current);
        await store.audit(
          tx,
          actor,
          'commerce.transport_card.saved',
          { type: 'org', id: sellerOrgId },
          {
            version,
            active: card.active,
            courier: card.courier,
            pickup: card.pickup,
            own: card.ownRates !== null,
            trucks: card.trucks.map((t) => t.vehicleClass),
          },
        );
        return { card: cardOf(written[0]!), version };
      });
    },

    /** T1, T2: the cards in force of these sellers, while buyers choose for this buyer. */
    async cardsFor(
      buyerOrgId: string | null,
      sellerOrgIds: readonly string[],
    ): Promise<Map<string, TransportCard>> {
      if (sellerOrgIds.length === 0 || !transportChoiceOn(settings, clock.now(), buyerOrgId)) {
        return new Map();
      }
      const rows = await db
        .select()
        .from(commerceTransportCards)
        .where(
          and(
            inArray(commerceTransportCards.sellerOrgId, [...new Set(sellerOrgIds)]),
            eq(commerceTransportCards.active, true),
          ),
        );
      return new Map(rows.map((r) => [r.sellerOrgId, cardOf(r)]));
    },

    /**
     * T3–T9: every way a carded seller's consignment may come to the site. `courier` is Logistics'
     * quote with TD-09's unloading (or null); `load` the one it worked out, when it did.
     */
    async consider(input: {
      card: TransportCard;
      sellerOrgId: string;
      originPincode: string | null;
      sitePincode: string;
      site: SiteFacts | null;
      leadDays: number;
      items: readonly { variantId: string; quantity: number }[];
      load?: Load | null | undefined;
      courier: OptionInputs['courier'];
      today: string;
      holidays: WorkingCalendar;
    }): Promise<{
      band: DistanceBand;
      options: TransportOption[];
      gstRateBps: number;
      load: Load | null;
    }> {
      const now = clock.now();
      const sac = settings.at(FREIGHT_SAC, now);
      const gstRateBps = await deps.ports.gstRateBps(sac, now);
      if (gstRateBps === undefined) {
        throw new AppError('TAX_RATE_MISSING', 500, `No GST rate for the freight SAC ${sac}.`);
      }
      const load = input.load !== undefined ? input.load : await deps.loadFor(input.items);
      const band = bandOf(input.originPincode, input.sitePincode);
      const readyDate = addWorkingDays(input.today, input.leadDays, input.holidays);
      const options = transportOptions({
        card: input.card,
        located: input.originPincode !== null,
        band,
        load,
        parcel: parcelLimits(settings, now),
        courier: input.courier,
        gstRateBps,
        readyDate,
        sellerDate: addWorkingDays(
          input.today,
          input.leadDays + input.card.prepDays,
          input.holidays,
        ),
        counter: {
          opensHour: settings.at(COUNTER_OPENS, now, party(input.sellerOrgId)),
          closesHour: settings.at(COUNTER_CLOSES, now, party(input.sellerOrgId)),
        },
        site: input.site,
        capacities: capacitiesOf(settings.at(VEHICLE_CAPACITIES, now, party(input.sellerOrgId))),
        limits: {
          handPieceKg: settings.at(HAND_PIECE),
          stairsLengthMm: settings.at(STAIRS_LENGTH),
        },
      });
      return { band, options, gstRateBps, load };
    },

    /** T12: each carded order's way as shown, in the checkout's transaction. */
    async placed(
      tx: Tx,
      input: {
        checkoutId: string;
        customerId: string;
        orders: readonly { id: string; sellerOrgId: string; transport: ConsignmentTransport }[];
      },
      actor: Actor,
    ): Promise<void> {
      const now = clock.now();
      for (const order of input.orders) {
        const chosen = order.transport.chosen;
        if (!chosen) continue;
        await tx.insert(commerceOrderTransport).values({
          orderId: order.id,
          checkoutId: input.checkoutId,
          customerId: input.customerId,
          sellerOrgId: order.sellerOrgId,
          mode: chosen.mode,
          vehicleClass: chosen.vehicleClass,
          band: order.transport.band,
          freightPaise: chosen.freightPaise ?? 0n,
          freightGstPaise: chosen.gstPaise ?? 0n,
          earliestDate: chosen.earliestDate,
          windowFrom: chosen.windowFrom,
          windowTo: chosen.windowTo,
          checkStatus: chosen.check,
          options: order.transport.options.map(storeOption),
          version: 1,
          createdAt: now,
          updatedAt: now,
        });
        await store.audit(
          tx,
          actor,
          'commerce.seller_order.transport_chosen',
          { type: 'materials_order', id: order.id },
          {
            checkoutId: input.checkoutId,
            mode: chosen.mode,
            vehicleClass: chosen.vehicleClass,
            band: order.transport.band,
            totalPaise: String(chosen.totalPaise ?? 0n),
          },
        );
      }
    },

    /** T15: an order's way and its asks; null when it was placed without a choice. */
    async ofOrder(orderId: string): Promise<OrderTransportView | null> {
      const transport = await rowOf(orderId);
      return transport ? { transport, changes: await changesOf(orderId) } : null;
    },

    /** T13: the queue's orders' ways, and whether a change waits for the seller. */
    async ofOrders(
      orderIds: readonly string[],
    ): Promise<Map<string, { transport: OrderTransport; changeAsked: boolean }>> {
      if (orderIds.length === 0) return new Map();
      const [rows, open] = await Promise.all([
        db
          .select()
          .from(commerceOrderTransport)
          .where(inArray(commerceOrderTransport.orderId, [...orderIds])),
        db
          .select({ orderId: commerceTransportChanges.orderId })
          .from(commerceTransportChanges)
          .where(
            and(
              inArray(commerceTransportChanges.orderId, [...orderIds]),
              eq(commerceTransportChanges.status, 'asked'),
            ),
          ),
      ]);
      const asked = new Set(open.map((o) => o.orderId));
      return new Map(
        rows.map((r) => [r.orderId, { transport: r, changeAsked: asked.has(r.orderId) }]),
      );
    },

    /** T13: the truck class the buyer chose for an order; null for any other way. */
    async chosenVehicle(orderId: string): Promise<TruckClass | null> {
      return (await rowOf(orderId))?.vehicleClass ?? null;
    },

    /** T14: the buyer asks to change how the order comes, naming the version read. */
    async ask(
      order: MaterialsOrder,
      input: { mode: TransportChoice['mode']; vehicleClass: TruckClass | null; version: number },
      actor: Actor,
    ): Promise<OrderTransportView> {
      return db.transaction(async (tx) => {
        const current = await store.lock(tx, order.id);
        const transport = await rowOf(order.id, tx);
        if (!transport) throw new AppError('NOT_FOUND', 404, 'This order has no transport choice.');
        if (transport.version !== input.version) {
          throw new AppError(
            'TRANSPORT_VERSION_CHANGED',
            409,
            'How this order comes changed since you read it; read it again.',
            { version: transport.version },
          );
        }
        const changes = await changesOf(order.id, tx);
        const [stop] = await tx
          .select({ orderId: commerceSharedTripStops.orderId })
          .from(commerceSharedTripStops)
          .where(eq(commerceSharedTripStops.orderId, order.id))
          .limit(1);
        const target = { mode: input.mode, vehicleClass: input.vehicleClass };
        assertChangeAllowed({
          current: { mode: transport.mode, vehicleClass: transport.vehicleClass },
          target,
          options: transport.options.map(optionOf),
          status: current.status,
          dispatchedParts: await partsSent(tx, order.id),
          sharedTrip: stop !== undefined,
          asks: changes.length,
          maxAsks: settings.at(CHANGE_ASKS_PER_ORDER),
          open: changes.some((c) => c.status === 'asked'),
        });
        const now = clock.now();
        const id = newId('tcr');
        await tx.insert(commerceTransportChanges).values({
          id,
          orderId: order.id,
          sellerOrgId: transport.sellerOrgId,
          customerId: transport.customerId,
          fromMode: transport.mode,
          fromVehicle: transport.vehicleClass,
          toMode: target.mode,
          toVehicle: target.vehicleClass,
          status: 'asked',
          askedBy: actor.id,
          askedAt: now,
        });
        await store.audit(
          tx,
          actor,
          'commerce.seller_order.transport_change_asked',
          { type: 'materials_order', id: order.id },
          { changeId: id, ...target },
        );
        return { transport, changes: await changesOf(order.id, tx) };
      });
    },

    /** T14: the buyer withdraws an ask the seller has not decided. */
    async withdraw(order: MaterialsOrder, changeId: string, actor: Actor) {
      return db.transaction(async (tx) => {
        const { change } = await lockedChange(tx, order, changeId);
        if (change.status !== 'asked') throw decided();
        await tx
          .update(commerceTransportChanges)
          .set({ status: 'withdrawn', decidedBy: actor.id, decidedAt: clock.now() })
          .where(eq(commerceTransportChanges.id, changeId));
        await store.audit(
          tx,
          actor,
          'commerce.seller_order.transport_change_withdrawn',
          { type: 'materials_order', id: order.id },
          { changeId },
        );
        return { transport: (await rowOf(order.id, tx))!, changes: await changesOf(order.id, tx) };
      });
    },

    /**
     * T14: the seller agrees or declines, with its note. An agreement is checked again under the
     * order's lock (nothing has left); the order then goes by the new way. No money moves.
     */
    async decide(
      order: MaterialsOrder,
      changeId: string,
      input: { agree: boolean; note: string | null },
      actor: Actor,
    ): Promise<OrderTransportView> {
      return db.transaction(async (tx) => {
        const { current, change } = await lockedChange(tx, order, changeId);
        if (change.status !== 'asked') throw decided();
        const now = clock.now();
        const transport = (await rowOf(order.id, tx))!;
        if (input.agree) {
          if (
            !['paid', 'confirmed'].includes(current.status) ||
            (await partsSent(tx, order.id)) > 0
          ) {
            throw new AppError(
              'ORDER_INVALID_STATE',
              409,
              'The goods have left or the order is closed: the way they come can no longer change.',
            );
          }
          const target = transport.options
            .map(optionOf)
            .find((o) => o.mode === change.toMode && o.vehicleClass === (change.toVehicle ?? null));
          await tx
            .update(commerceOrderTransport)
            .set({
              mode: change.toMode,
              vehicleClass: change.toVehicle,
              checkStatus: target?.check ?? null,
              version: transport.version + 1,
              updatedAt: now,
            })
            .where(eq(commerceOrderTransport.orderId, order.id));
        }
        await tx
          .update(commerceTransportChanges)
          .set({
            status: input.agree ? 'agreed' : 'declined',
            note: input.note,
            decidedBy: actor.id,
            decidedAt: now,
          })
          .where(eq(commerceTransportChanges.id, changeId));
        await store.audit(
          tx,
          actor,
          input.agree
            ? 'commerce.seller_order.transport_change_agreed'
            : 'commerce.seller_order.transport_change_declined',
          { type: 'materials_order', id: order.id },
          {
            changeId,
            toMode: change.toMode,
            toVehicle: change.toVehicle,
            noted: input.note !== null,
          },
        );
        return { transport: (await rowOf(order.id, tx))!, changes: await changesOf(order.id, tx) };
      });
    },
  };
}

export type Transport = ReturnType<typeof createTransport>;

/** The orders a checkout placed, for `placed`: only those whose quote carries a choice. */
export function transportOrders(
  orders: readonly { id: string; sellerOrgId: string; key: string }[],
  quotes: ReadonlyMap<
    string,
    { transport?: ConsignmentTransport | undefined; deliveryMode: string }
  >,
) {
  return orders.flatMap((o) => {
    const transport = quotes.get(o.key)?.transport;
    return transport?.chosen ? [{ id: o.id, sellerOrgId: o.sellerOrgId, transport }] : [];
  });
}
