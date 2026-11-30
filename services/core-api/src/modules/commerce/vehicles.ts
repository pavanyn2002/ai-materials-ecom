// Vehicle suitability (docs/design/handover.md V6–V8; plan TD-19): each consignment checked
// at checkout (its load against the vehicle that carries it and the site's access), a checkout
// refused when a business's policy says so, and the supplier's own vehicle checked before it
// leaves with what it carries (the whole order or one part: a changed load is checked again).
import { AppError, type Clock } from '@platform/kernel';
import type { Tx } from '@platform/outbox';
import {
  capacitiesOf,
  loadOf,
  VEHICLE_CAPACITIES,
  type Load,
  type VehicleCapacity,
  type VehicleClass,
} from '../logistics';
import type { SettingsReader } from '../settings';
import type { ConsignmentQuote } from './checkout-pricing';
import type { DeliveryMode } from './checkout-rules';
import type { SiteFacts } from './fulfilment-rules';
import type { MarketplaceLogistics } from './logistics-port';
import type { PartLine } from './receiving-rules';
import type { MaterialsOrder } from './schema';
import type { OrderFulfilment } from './schema-fulfilment';
import type { Actor, OrderStore } from './store';
import {
  checkVehicle,
  vehicleClassOf,
  vehicleVerdict,
  type HandlingLimits,
  type VehicleCheck,
} from './vehicle-rules';
import {
  HAND_PIECE,
  STAIRS_LENGTH,
  VEHICLE_CHECKOUT_POLICY,
  VEHICLE_DISPATCH_POLICY,
} from './vehicle-settings';

/** What the supplier says of the vehicle it sends (V8). */
export interface VehicleInput {
  vehicleClass?: string | null | undefined;
  /** It looked at what the check asks to be reviewed. */
  vehicleConfirmed?: boolean | undefined;
}

/** V8: the check's audit, written in the transaction the goods leave in (none if they do not). */
export type VehicleRecord = (tx: Tx) => Promise<void>;

export function createVehicles(deps: {
  clock: Clock;
  settings: SettingsReader;
  store: OrderStore;
  logistics?: MarketplaceLogistics | undefined;
  /** The order's frozen site facts (supplier-fulfilment.md F3). */
  fulfilment: { of: (orderId: string) => Promise<OrderFulfilment | undefined> };
  /** buyer-transport.md T13 (TD-30): the truck class the buyer chose; none unset. */
  chosenVehicle?: ((orderId: string) => Promise<VehicleClass | null>) | undefined;
}) {
  const { clock, settings, store } = deps;

  const party = (orgId: string | null | undefined) => (orgId ? `party:${orgId}` : undefined);
  const capacities = (sellerOrgId?: string | undefined): VehicleCapacity[] =>
    capacitiesOf(settings.at(VEHICLE_CAPACITIES, clock.now(), party(sellerOrgId)));
  const limits = (): HandlingLimits => ({
    handPieceKg: settings.at(HAND_PIECE),
    stairsLengthMm: settings.at(STAIRS_LENGTH),
  });

  /** V3: the goods' load from their packed sizes; null when some have none. */
  async function loadFor(
    items: readonly { variantId: string; quantity: number }[],
  ): Promise<Load | null> {
    if (!deps.logistics || items.length === 0) return null;
    try {
      return loadOf(await deps.logistics.quotes.parcelsFor(items));
    } catch (error) {
      if (error instanceof AppError && error.code === 'PARCEL_UNKNOWN') return null;
      throw error;
    }
  }

  /** The goods leaving: a part's lines (each at most what its line has), or the whole order. */
  function itemsOf(order: MaterialsOrder, lines: readonly PartLine[] | null) {
    if (!lines) return order.lines.map((l) => ({ variantId: l.variantId, quantity: l.quantity }));
    const byNo = new Map(order.lines.map((l) => [l.lineNo, l]));
    return lines.flatMap((p) => {
      const line = byNo.get(p.lineNo);
      if (!line || p.quantity > line.quantity) {
        throw new AppError(
          'PART_INVALID',
          422,
          'A part has at most what each line of the order has.',
        );
      }
      return p.quantity > 0 ? [{ variantId: line.variantId, quantity: p.quantity }] : [];
    });
  }

  /** V8: the check of what leaves now, against the vehicle named and the frozen site. */
  async function checkLeaving(
    order: MaterialsOrder,
    lines: readonly PartLine[] | null,
    vehicle: VehicleClass | null,
  ): Promise<VehicleCheck> {
    const [load, frozen] = await Promise.all([
      loadFor(itemsOf(order, lines)),
      deps.fulfilment.of(order.id),
    ]);
    return checkVehicle({
      load,
      capacities: capacities(order.sellerOrgId),
      site: frozen?.site ?? null,
      vehicle,
      collected: order.deliveryMode === 'pickup',
      limits: limits(),
    });
  }

  return {
    loadFor,

    /**
     * V7: a consignment's check at checkout, or undefined while the business's policy is off. The
     * carrier's vehicle for a platform delivery; the supplier's own fleet for its delivery; the
     * buyer's own at the counter (no site).
     */
    async forConsignment(input: {
      deliveryMode: DeliveryMode;
      sellerOrgId: string;
      buyerOrgId: string | null;
      items: readonly { variantId: string; quantity: number }[];
      /** The carrier's load, when Logistics already worked it out. */
      load?: Load | null | undefined;
      carrierVehicle: VehicleClass | null;
      site: SiteFacts | null;
    }): Promise<VehicleCheck | undefined> {
      if (settings.at(VEHICLE_CHECKOUT_POLICY, clock.now(), party(input.buyerOrgId)) === 'off') {
        return undefined;
      }
      const load = input.load !== undefined ? input.load : await loadFor(input.items);
      return checkVehicle({
        load,
        capacities: capacities(input.deliveryMode === 'seller' ? input.sellerOrgId : undefined),
        site: input.site,
        vehicle: input.deliveryMode === 'platform' ? input.carrierVehicle : null,
        collected: input.deliveryMode === 'pickup',
        limits: limits(),
      });
    },

    /** V7: a business whose policy refuses misfits does not check out with one. */
    assertCheckout(buyerOrgId: string | null, quotes: ReadonlyMap<string, ConsignmentQuote>) {
      if (settings.at(VEHICLE_CHECKOUT_POLICY, clock.now(), party(buyerOrgId)) !== 'refuse') return;
      const misfits = [...quotes.values()].filter(
        (q) => q.explained?.vehicle && vehicleVerdict(q.explained.vehicle, 'refuse') === 'refuse',
      );
      if (misfits.length === 0) return;
      throw new AppError(
        'VEHICLE_UNSUITABLE',
        422,
        'No vehicle can bring some of this to the site as it stands; see each delivery’s vehicle.',
        {
          consignments: misfits.map((q) => ({
            sellerOrgId: q.sellerOrgId,
            locationId: q.locationId,
            reasons: q.explained!.vehicle!.reasons,
          })),
        },
      );
    },

    /** V8 (and a changed load): the check of what would leave, with no record. */
    preview: (order: MaterialsOrder, lines: readonly PartLine[] | null, vehicle: string | null) =>
      checkLeaving(order, lines, vehicleClassOf(vehicle)),

    /**
     * V8: before the supplier's own vehicle leaves with the whole order or a part. Under the
     * supplier's refusing policy the vehicle must be named (422 `VEHICLE_INVALID`), a known misfit
     * is refused (409 `VEHICLE_UNSUITABLE`) and a check that asks for a review needs the supplier
     * to confirm it looked (409 `VEHICLE_REVIEW_REQUIRED`); otherwise it goes ahead. The check's
     * audit, with what was named and confirmed, is returned for the caller to write in the
     * transaction the goods leave in: a dispatch or part that fails records nothing.
     */
    async beforeDispatch(
      order: MaterialsOrder,
      lines: readonly PartLine[] | null,
      input: VehicleInput,
      actor: Actor,
    ): Promise<VehicleRecord | null> {
      // buyer-transport.md T13: the truck the buyer chose and paid for is the one that goes;
      // another needs the buyer's ask and the supplier's agreement (T14).
      const chosen =
        order.deliveryMode === 'seller' ? ((await deps.chosenVehicle?.(order.id)) ?? null) : null;
      if (chosen && input.vehicleClass && input.vehicleClass !== chosen) {
        throw new AppError(
          'VEHICLE_NOT_CHOSEN',
          409,
          'The buyer chose another vehicle for this order; send that one, or ask the buyer to change it.',
          { chosen },
        );
      }
      const named = input.vehicleClass ?? chosen;
      const policy = settings.at(VEHICLE_DISPATCH_POLICY, clock.now(), party(order.sellerOrgId));
      if (policy === 'off') return null;
      if (named && !vehicleClassOf(named)) {
        throw new AppError('VEHICLE_INVALID', 422, 'Choose the vehicle you send.');
      }
      // Without a vehicle named, the check could not find it too small or too large.
      if (policy === 'refuse' && !named && order.deliveryMode !== 'pickup') {
        throw new AppError(
          'VEHICLE_INVALID',
          422,
          'Choose the vehicle you send: it is checked against the load and the site.',
        );
      }
      const check = await checkLeaving(order, lines, vehicleClassOf(named));
      const verdict = vehicleVerdict(check, policy);
      const details = {
        reasons: check.reasons,
        needed: check.needed,
        vehicle: check.vehicle,
        siteLargest: check.siteLargest,
      };
      if (verdict === 'refuse') {
        throw new AppError(
          'VEHICLE_UNSUITABLE',
          409,
          'This vehicle cannot carry this load to the site; send another vehicle, or less in a part.',
          details,
        );
      }
      if (verdict === 'confirm' && input.vehicleConfirmed !== true) {
        throw new AppError(
          'VEHICLE_REVIEW_REQUIRED',
          409,
          'Some facts are missing or the load needs care: check them and confirm the vehicle.',
          details,
        );
      }
      return async (tx) => {
        await store.audit(
          tx,
          actor,
          'commerce.seller_order.vehicle_checked',
          { type: 'materials_order', id: order.id },
          {
            ...details,
            status: check.status,
            policy,
            part: lines !== null,
            confirmed: input.vehicleConfirmed === true,
          },
        );
      };
    },
  };
}

export type Vehicles = ReturnType<typeof createVehicles>;
