// Serviceability, freight and the delivery promise (docs/design/logistics.md §1, L1, L2): what a
// checkout shows before the customer pays, and what a shipment is created with.
import { AppError, istDate, type Clock } from '@platform/kernel';
import { FREIGHT_MARGIN, FREIGHT_SAC } from '../pricing';
import type { SettingsReader } from '../settings';
import { TOP_BAND_VEHICLE, vehicleClassFor, type VehicleClass } from './pickup-rules';
import { PICKUP_AFTER_READY, VEHICLE_CAPACITIES, VEHICLE_SIZE_CHECK } from './register';
import {
  capacitiesOf,
  CARRY_LIMITS,
  largerVehicle,
  largestAvailable,
  loadOf,
  vehicleFor,
  type CarryLimit,
  type Load,
} from './vehicle-rules';
import { LogisticsUnavailableError, type LogisticsProvider } from './provider';
import type { LogisticsPorts } from './ports';
import {
  actualGrams,
  deliveryPromise,
  MAX_ITEMS,
  MAX_LEAD_DAYS,
  MAX_QUANTITY,
  PINCODE,
  priceFreight,
  resolveParcels,
  type DeliveryPromise,
  type Freight,
  type Parcel,
  type ParcelSize,
} from './rules';
import type { Settings } from './settings';

/** One seller's goods to one PIN code. */
export interface ConsignmentInput {
  sellerOrgId: string;
  /** Where it ships from; the seller's registered address when left out. */
  pickupPincode?: string | undefined;
  /** Q4: the seller's working days to ready; the port's (R1-12's offers) when left out. */
  leadDays?: number | undefined;
  /** The goods' taxable value plus GST, when known (the carrier may insure on it). */
  declaredValuePaise?: bigint | undefined;
  items: readonly { variantId: string; quantity: number }[];
}

export interface ConsignmentQuote {
  sellerOrgId: string;
  pickupPincode: string;
  deliveryPincode: string;
  serviceable: boolean;
  items: { variantId: string; quantity: number }[];
  parcels: Parcel[];
  weightGrams: number;
  leadDays: number;
  /** Null when the carrier does not serve the pair. */
  chargeableWeightGrams: number | null;
  transitDays: number | null;
  promise: DeliveryPromise | null;
  freight: Freight | null;
  /**
   * pickup-otp.md P7: the vehicle the carrier sends for the chargeable weight, or a larger one
   * its volume or longest piece needs, or its weight past the bands' top (handover.md V5); null
   * unserved.
   */
  vehicleClass: VehicleClass | null;
  /** handover.md V3: the load's weight, volume, longest and heaviest piece. */
  load: Load | null;
}

/** A carrier outage is the caller's 503; a refusal keeps its own code. */
export async function carrier<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof LogisticsUnavailableError) {
      throw new AppError('LOGISTICS_UNAVAILABLE', 503, 'Delivery is unavailable; try again.');
    }
    throw error;
  }
}

export function createQuotes(deps: {
  clock: Clock;
  provider: LogisticsProvider;
  ports: LogisticsPorts;
  settings: Settings;
  /** Q6: freight's SAC and the platform's margin on it (configuration.md §10 S2). */
  register: SettingsReader;
}) {
  const { clock, provider, ports, settings } = deps;

  /** Q8: each item's parcels from Catalogue, else its category's default. */
  async function parcelsFor(items: ConsignmentInput['items']): Promise<Parcel[]> {
    const variants = await ports.variants([...new Set(items.map((i) => i.variantId))]);
    const categoryIds = [...new Set(variants.flatMap((v) => v.categoryPath))];
    const defaults = new Map<string, ParcelSize>(
      (await settings.parcelDefaults(categoryIds)).map((d) => [
        d.categoryId,
        {
          weightGrams: d.weightGrams,
          lengthMm: d.lengthMm,
          widthMm: d.widthMm,
          heightMm: d.heightMm,
        },
      ]),
    );
    return resolveParcels(items, new Map(variants.map((v) => [v.id, v])), defaults);
  }

  async function pickupOf(input: ConsignmentInput): Promise<string> {
    const pincode = input.pickupPincode ?? (await ports.sellerPincode(input.sellerOrgId));
    if (!pincode) {
      throw new AppError('PICKUP_UNKNOWN', 422, 'This seller has no address to collect from.');
    }
    return pincode;
  }

  async function leadDaysOf(input: ConsignmentInput): Promise<number> {
    const days =
      input.leadDays ??
      (await ports.leadDays(
        input.sellerOrgId,
        input.items.map((i) => i.variantId),
      ));
    if (!Number.isInteger(days) || days < 0 || days > MAX_LEAD_DAYS) {
      throw new AppError('LEAD_DAYS_INVALID', 422, `Lead days are 0 to ${MAX_LEAD_DAYS}.`);
    }
    return days;
  }

  /** L1, L2: whether the carrier serves it, and if so the freight and the promise. */
  async function quoteConsignment(
    deliveryPincode: string,
    input: ConsignmentInput,
    /** The carrier to ask (a shipment's chosen instance); the one taking new work by default. */
    using: LogisticsProvider = provider,
  ): Promise<ConsignmentQuote> {
    const { items } = input;
    const badQuantity = (q: number) => !Number.isInteger(q) || q < 1 || q > MAX_QUANTITY;
    if (
      items.length === 0 ||
      items.length > MAX_ITEMS ||
      items.some((i) => badQuantity(i.quantity))
    ) {
      throw new AppError(
        'ITEMS_INVALID',
        422,
        `A consignment has 1 to ${MAX_ITEMS} items, each 1 to ${MAX_QUANTITY} units.`,
      );
    }
    if (!PINCODE.test(deliveryPincode)) {
      throw new AppError('PINCODE_INVALID', 422, `Bad PIN code ${deliveryPincode}.`);
    }
    const [pickupPincode, parcels, leadDays] = await Promise.all([
      pickupOf(input),
      parcelsFor(input.items),
      leadDaysOf(input),
    ]);
    const base = {
      sellerOrgId: input.sellerOrgId,
      pickupPincode,
      deliveryPincode,
      items: input.items.map((i) => ({ variantId: i.variantId, quantity: i.quantity })),
      parcels,
      weightGrams: actualGrams(parcels),
      leadDays,
      load: loadOf(parcels),
    };
    const served = await carrier(() => using.serviceability(pickupPincode, deliveryPincode));
    // R3-16: freight is invoiced as {Brand}'s fee with GST alone; while a levy besides GST falls
    // on its SAC the platform does not carry it (the seller's own delivery and pickup remain),
    // rather than carry it without the levy (fail closed). None in force: as before.
    const levied =
      served.serviceable && ports.levied
        ? await ports.levied(deps.register.at(FREIGHT_SAC, clock.now()), clock.now())
        : false;
    if (!served.serviceable || levied) {
      return {
        ...base,
        serviceable: false,
        chargeableWeightGrams: null,
        transitDays: null,
        promise: null,
        freight: null,
        vehicleClass: null,
      };
    }
    const now = clock.now();
    const rate = await carrier(() =>
      using.rate({
        pickupPincode,
        deliveryPincode,
        parcels,
        declaredValuePaise: input.declaredValuePaise ?? 0n,
      }),
    );
    const today = istDate(now);
    const [gstRateBps, holidays, bands] = await Promise.all([
      // Q6: freight is the platform's courier service, taxed at its SAC's rate.
      ports.taxRateBps(deps.register.at(FREIGHT_SAC, now), now),
      settings.holidaysFrom(today),
      settings.vehicleBands(),
    ]);
    return {
      ...base,
      serviceable: true,
      chargeableWeightGrams: rate.chargeableWeightGrams,
      transitDays: rate.transitDays,
      promise: deliveryPromise({
        today,
        leadDays,
        transitDays: rate.transitDays,
        holidays,
        pickupAfterDays: deps.register.at(PICKUP_AFTER_READY, now),
      }),
      freight: priceFreight({
        carrierRatePaise: rate.ratePaise,
        marginBps: BigInt(deps.register.at(FREIGHT_MARGIN, now)),
        gstRateBps: BigInt(gstRateBps),
      }),
      vehicleClass: sendable(vehicleClassFor(rate.chargeableWeightGrams, bands), base.load, now),
    };
  }

  /**
   * V5: the band's vehicle, or a larger one when the load needs it: by its volume and longest
   * piece always, and by its weight only in the top band (Ops' bands decide by weight within
   * them, P7; past the three-wheeler's they stop at the mini truck, so a load over its weight
   * needs a larger one). The largest the carrier has when none carries it: the check in Commerce
   * says so.
   */
  function sendable(byWeight: VehicleClass, load: Load | null, now: Date): VehicleClass {
    if (!load || !deps.register.at(VEHICLE_SIZE_CHECK, now)) return byWeight;
    const capacities = capacitiesOf(deps.register.at(VEHICLE_CAPACITIES, now));
    const by: readonly CarryLimit[] =
      byWeight === TOP_BAND_VEHICLE ? CARRY_LIMITS : ['volume', 'length'];
    const needed = vehicleFor(load, capacities, by) ?? largestAvailable(capacities);
    return needed ? largerVehicle(byWeight, needed) : byWeight;
  }

  return {
    parcelsFor,
    quoteConsignment,

    async serviceability(pickupPincode: string, deliveryPincode: string) {
      return carrier(() => provider.serviceability(pickupPincode, deliveryPincode));
    },

    /** §4: every seller's consignment to one PIN code, as a checkout shows it. */
    async quote(input: { deliveryPincode: string; consignments: readonly ConsignmentInput[] }) {
      const consignments = await Promise.all(
        input.consignments.map((c) => quoteConsignment(input.deliveryPincode, c)),
      );
      return {
        deliveryPincode: input.deliveryPincode,
        serviceable: consignments.every((c) => c.serviceable),
        consignments,
        freightTotalPaise: consignments.reduce((sum, c) => sum + (c.freight?.totalPaise ?? 0n), 0n),
      };
    },

    /**
     * R1-12's `DeliveryEstimates` port (offers.md §6): for each origin PIN code, the carrier's
     * transit days to the destination, or null where it does not deliver (or the origin has no PIN
     * code yet).
     */
    async transitDays(
      origins: readonly { pincode: string | null }[],
      destinationPincode: string,
    ): Promise<(number | null)[]> {
      return Promise.all(
        origins.map(async ({ pincode }) => {
          if (!pincode) return null;
          const served = await carrier(() => provider.serviceability(pincode, destinationPincode));
          return served.serviceable ? served.transitDays : null;
        }),
      );
    },
  };
}

export type Quotes = ReturnType<typeof createQuotes>;
