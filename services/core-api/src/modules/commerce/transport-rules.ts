// Buyer-chosen transport (docs/design/buyer-transport.md; TD-30), pure: the ways a seller's card
// offers to bring a consignment (its own delivery, the platform's courier for parcels, a truck of a
// class, a store pickup), each with its price, earliest slot and TD-19's vehicle check, and why a
// way is not on offer; the PIN code zones a card prices by; the default way; a checkout's choice
// matched to what was shown; and when a placed order's way may be changed (only with the seller).
import { AppError } from '@platform/kernel';
import type { Load, VehicleCapacity } from '../logistics';
import { pct } from '../pricing';
import type { SiteFacts } from './fulfilment-rules';
import type { OrderStatus } from './rules';
import {
  checkVehicle,
  VEHICLE_REASONS,
  type HandlingLimits,
  type VehicleStatus,
} from './vehicle-rules';

/** T3: the seller's own delivery, the platform's courier, a truck of a class, a store pickup. */
export const TRANSPORT_MODES = ['seller', 'courier', 'truck', 'pickup'] as const;
export type TransportMode = (typeof TRANSPORT_MODES)[number];
/** The ways delivered to the site: what a checkout's choice names (pickup is E4's tick). */
export const DELIVERED_MODES = ['seller', 'courier', 'truck'] as const;
export type DeliveredMode = (typeof DELIVERED_MODES)[number];

/** T4: tempo, mini truck, LCV, HCV/trailer, as TD-19's classes. */
export const TRUCK_CLASSES = ['three_wheeler', 'mini_truck', 'pickup_truck', 'truck'] as const;
export type TruckClass = (typeof TRUCK_CLASSES)[number];

/** T6: PIN code zones, nearest first. */
export const DISTANCE_BANDS = ['local', 'city', 'region', 'outstation'] as const;
export type DistanceBand = (typeof DISTANCE_BANDS)[number];
/** A price per band before GST, in paise; null where the way is not offered. */
export type BandRates = Record<DistanceBand, bigint | null>;

/** Why a way is not on offer, or what its vehicle check asks to be looked at. */
export const TRANSPORT_REASONS = [
  /** A city-wide offer: no location for a carrier to collect from or a buyer to collect at. */
  'no_origin',
  /** The courier: some goods have no packed size or weight. */
  'load_unknown',
  /** The courier: a piece, its length or the whole is more than a parcel. */
  'not_parcel',
  /** The courier: the carrier does not serve the site or the origin. */
  'not_serviceable',
  /** The card has no price for this band. */
  'out_of_range',
  ...VEHICLE_REASONS.filter((r) => r !== 'load_unknown'),
] as const;
export type TransportReason = (typeof TRANSPORT_REASONS)[number];

/** T2: what a seller offers, and at what rates. */
export interface TransportCard {
  /** In force: the seller's consignments are offered by it. */
  active: boolean;
  courier: boolean;
  pickup: boolean;
  /** Its own delivery's rates; null when it does not deliver itself. */
  ownRates: BandRates | null;
  trucks: { vehicleClass: TruckClass; rates: BandRates }[];
  /** Working days it needs to arrange its own vehicle once the goods are ready. */
  prepDays: number;
  /** Its delivery window, whole hours IST. */
  windowFrom: number;
  windowTo: number;
}

/** The largest single rate a card takes (₹10,00,000), and the most days to arrange a vehicle. */
export const MAX_RATE_PAISE = 100_000_000n;
export const MAX_PREP_DAYS = 7;

/** T2: what is wrong with a card; none when it may be saved. */
export function cardProblems(card: TransportCard): string[] {
  const problems: string[] = [];
  if (!Number.isInteger(card.prepDays) || card.prepDays < 0 || card.prepDays > MAX_PREP_DAYS) {
    problems.push(`the days to arrange a vehicle are 0 to ${MAX_PREP_DAYS}`);
  }
  const hourOk = (h: number, min: number, max: number) =>
    Number.isInteger(h) && h >= min && h <= max;
  if (!hourOk(card.windowFrom, 0, 22) || !hourOk(card.windowTo, 1, 23)) {
    problems.push('the window is whole hours of the day');
  } else if (card.windowFrom >= card.windowTo) {
    problems.push('the window opens before it closes');
  }
  const checkRates = (rates: BandRates, what: string) => {
    const priced = DISTANCE_BANDS.filter((b) => rates[b] !== null);
    if (priced.length === 0) problems.push(`${what} has a price for at least one distance`);
    if (priced.some((b) => rates[b]! < 0n || rates[b]! > MAX_RATE_PAISE)) {
      problems.push(`${what}'s prices are 0 to ${MAX_RATE_PAISE} paise`);
    }
  };
  if (card.ownRates) checkRates(card.ownRates, 'your own delivery');
  const seen = new Set<string>();
  for (const truck of card.trucks) {
    if (!(TRUCK_CLASSES as readonly string[]).includes(truck.vehicleClass)) {
      problems.push(`${truck.vehicleClass} is not a truck class`);
      continue;
    }
    if (seen.has(truck.vehicleClass)) problems.push(`${truck.vehicleClass} is listed once`);
    seen.add(truck.vehicleClass);
    checkRates(truck.rates, truck.vehicleClass);
  }
  const offers = card.courier || card.pickup || card.ownRates !== null || card.trucks.length > 0;
  if (card.active && !offers) problems.push('a card in force offers at least one way');
  return problems;
}

/**
 * T6: the zone between an origin's PIN code and the site's: the same code, the same sorting
 * district (three digits), region (two), or beyond. A city-wide offer delivers in its own city.
 */
export function bandOf(originPincode: string | null, sitePincode: string): DistanceBand {
  if (originPincode === null) return 'city';
  if (originPincode === sitePincode) return 'local';
  if (originPincode.slice(0, 3) === sitePincode.slice(0, 3)) return 'city';
  if (originPincode.slice(0, 2) === sitePincode.slice(0, 2)) return 'region';
  return 'outstation';
}

/** T5: the most a parcel weighs or measures. */
export interface ParcelLimits {
  maxPieceKg: number;
  maxTotalKg: number;
  maxLengthMm: number;
}

/** T5: why a courier does not take a load; null when it is a parcel. */
export function parcelReason(load: Load | null, limits: ParcelLimits): TransportReason | null {
  if (!load) return 'load_unknown';
  const parcel =
    load.heaviestPieceGrams <= limits.maxPieceKg * 1_000 &&
    load.longestMm <= limits.maxLengthMm &&
    load.weightGrams <= limits.maxTotalKg * 1_000;
  return parcel ? null : 'not_parcel';
}

/** One way to bring a consignment, as the buyer is shown it. Money in paise; dates IST. */
export interface TransportOption {
  mode: TransportMode;
  /** A truck's class; null for every other way. */
  vehicleClass: TruckClass | null;
  available: boolean;
  /** Why not, or what a truck's check asks to be looked at. */
  reasons: TransportReason[];
  /** Before GST: the courier's carriage and unloading, or the seller's rate. Null when not on offer. */
  freightPaise: bigint | null;
  gstPaise: bigint | null;
  totalPaise: bigint | null;
  earliestDate: string | null;
  /** `HH:00`; null for the courier (the carrier's day). */
  windowFrom: string | null;
  windowTo: string | null;
  /** A truck's vehicle check (V6); null for every other way. */
  check: VehicleStatus | null;
}

/** What the options are worked out from. */
export interface OptionInputs {
  card: TransportCard;
  /** The consignment ships from a seller's location (not a city-wide offer). */
  located: boolean;
  band: DistanceBand;
  load: Load | null;
  parcel: ParcelLimits;
  /** Logistics' quote with TD-09's unloading; null when it was not asked or failed. */
  courier: {
    serviceable: boolean;
    freightPaise: bigint;
    gstPaise: bigint;
    promisedDate: string | null;
  } | null;
  /** GST on freight (the freight SAC's rate). */
  gstRateBps: number;
  /** The goods ready (their lead days), and ready with the seller's own vehicle arranged. */
  readyDate: string;
  sellerDate: string;
  /** The counter's hours (TD-19 P1). */
  counter: { opensHour: number; closesHour: number };
  site: Pick<SiteFacts, 'largestVehicle' | 'floor' | 'lift'> | null;
  /** The seller's own fleet's capacities (TD-19 V2). */
  capacities: readonly VehicleCapacity[];
  limits: HandlingLimits;
}

const hour = (h: number) => `${String(h).padStart(2, '0')}:00`;

const unavailable = (
  mode: TransportMode,
  vehicleClass: TruckClass | null,
  reasons: TransportReason[],
  check: VehicleStatus | null = null,
): TransportOption => ({
  mode,
  vehicleClass,
  available: false,
  reasons,
  freightPaise: null,
  gstPaise: null,
  totalPaise: null,
  earliestDate: null,
  windowFrom: null,
  windowTo: null,
  check,
});

/** T3–T9: every way the card offers, in a fixed order: courier, the seller, trucks, pickup. */
export function transportOptions(input: OptionInputs): TransportOption[] {
  const { card } = input;
  const options: TransportOption[] = [];
  /** T8: the seller's rate with GST, in its window after its days. */
  const sellerCarried = (
    mode: 'seller' | 'truck',
    vehicleClass: TruckClass | null,
    rates: BandRates,
    reasons: TransportReason[],
    check: VehicleStatus | null,
  ): TransportOption => {
    const rate = rates[input.band];
    if (rate === null) return unavailable(mode, vehicleClass, ['out_of_range'], check);
    const gst = pct(rate, BigInt(input.gstRateBps));
    return {
      mode,
      vehicleClass,
      available: true,
      reasons,
      freightPaise: rate,
      gstPaise: gst,
      totalPaise: rate + gst,
      earliestDate: input.sellerDate,
      windowFrom: hour(card.windowFrom),
      windowTo: hour(card.windowTo),
      check,
    };
  };
  if (card.courier) {
    const parcel = input.located ? parcelReason(input.load, input.parcel) : null;
    const courier = input.courier;
    options.push(
      !input.located
        ? unavailable('courier', null, ['no_origin'])
        : parcel
          ? unavailable('courier', null, [parcel])
          : !courier?.serviceable
            ? unavailable('courier', null, ['not_serviceable'])
            : {
                mode: 'courier',
                vehicleClass: null,
                available: true,
                reasons: [],
                freightPaise: courier.freightPaise,
                gstPaise: courier.gstPaise,
                totalPaise: courier.freightPaise + courier.gstPaise,
                earliestDate: courier.promisedDate,
                windowFrom: null,
                windowTo: null,
                check: null,
              },
    );
  }
  if (card.ownRates) options.push(sellerCarried('seller', null, card.ownRates, [], null));
  const trucks = [...card.trucks].sort(
    (a, b) => TRUCK_CLASSES.indexOf(a.vehicleClass) - TRUCK_CLASSES.indexOf(b.vehicleClass),
  );
  for (const truck of trucks) {
    // T7: the load against this class with the seller's own fleet, and the site.
    const check = checkVehicle({
      load: input.load,
      capacities: input.capacities,
      site: input.site,
      vehicle: truck.vehicleClass,
      collected: false,
      limits: input.limits,
    });
    const reasons: TransportReason[] = [...check.reasons];
    options.push(
      check.status === 'unsuitable'
        ? unavailable('truck', truck.vehicleClass, reasons, check.status)
        : sellerCarried('truck', truck.vehicleClass, truck.rates, reasons, check.status),
    );
  }
  if (card.pickup) {
    options.push(
      input.located
        ? {
            mode: 'pickup',
            vehicleClass: null,
            available: true,
            reasons: [],
            freightPaise: 0n,
            gstPaise: 0n,
            totalPaise: 0n,
            earliestDate: input.readyDate,
            windowFrom: hour(input.counter.opensHour),
            windowTo: hour(input.counter.closesHour),
            check: null,
          }
        : unavailable('pickup', null, ['no_origin']),
    );
  }
  return options;
}

/** A way named by a buyer: its mode and, for a truck, its class. */
export interface TransportChoice {
  mode: TransportMode;
  vehicleClass: TruckClass | null;
}

export const sameWay = (a: TransportChoice, b: TransportChoice): boolean =>
  a.mode === b.mode && (a.vehicleClass ?? null) === (b.vehicleClass ?? null);

const MODE_ORDER: Record<TransportMode, number> = { courier: 0, seller: 1, truck: 2, pickup: 3 };
const rankOf = (o: TransportOption) =>
  MODE_ORDER[o.mode] * 10 + (o.vehicleClass ? TRUCK_CLASSES.indexOf(o.vehicleClass) : 0);

/**
 * T10: the cheapest way delivered (with GST), ties to the earliest day, then courier, the seller,
 * trucks smallest first. Never a pickup (the buyer ticks that); null when nothing delivers.
 */
export function defaultOption(options: readonly TransportOption[]): TransportOption | null {
  const delivered = options.filter((o) => o.available && o.mode !== 'pickup');
  if (delivered.length === 0) return null;
  return [...delivered].sort(
    (a, b) =>
      (a.totalPaise! < b.totalPaise! ? -1 : a.totalPaise! > b.totalPaise! ? 1 : 0) ||
      (a.earliestDate ?? '9999-12-31').localeCompare(b.earliestDate ?? '9999-12-31') ||
      rankOf(a) - rankOf(b),
  )[0]!;
}

/** T10: the way asked when on offer; else the default, with what was asked and is not on offer. */
export function pickOption(
  options: readonly TransportOption[],
  asked: TransportChoice | undefined,
): { chosen: TransportOption | null; asked: TransportChoice | null } {
  const found = asked ? options.find((o) => sameWay(o, asked)) : undefined;
  if (found?.available && found.mode !== 'pickup') return { chosen: found, asked: null };
  return {
    chosen: defaultOption(options),
    asked: asked ? { mode: asked.mode, vehicleClass: asked.vehicleClass ?? null } : null,
  };
}

/**
 * T11: a checkout's choice is a way on offer at the total it was shown (with GST): not on offer is
 * 409 `TRANSPORT_UNAVAILABLE`, another total 409 `TRANSPORT_CHANGED`.
 */
export function assertChoice(
  options: readonly TransportOption[],
  choice: TransportChoice & { totalPaise: bigint },
): TransportOption {
  const found = options.find((o) => sameWay(o, choice));
  if (!found || !found.available || found.mode === 'pickup') {
    throw new AppError(
      'TRANSPORT_UNAVAILABLE',
      409,
      'That way of bringing it is no longer on offer; choose another.',
      { reasons: found?.reasons ?? [] },
    );
  }
  if (found.totalPaise !== choice.totalPaise) {
    throw new AppError(
      'TRANSPORT_CHANGED',
      409,
      'The price of bringing it changed since you saw it; look at it again.',
      { totalPaise: String(found.totalPaise) },
    );
  }
  return found;
}

/** T14: the ways a change may go between: the seller's own, and its trucks. */
const CHANGEABLE: readonly TransportMode[] = ['seller', 'truck'];

/**
 * T14: whether the buyer may ask to change a placed order's way: only between the seller-carried
 * ways shown at placement, never a courier's, a pickup's or a shared trip's; before anything left;
 * one ask open at a time and a limited number.
 */
export function assertChangeAllowed(input: {
  current: TransportChoice;
  target: TransportChoice;
  /** The options as shown at placement. */
  options: readonly TransportOption[];
  status: OrderStatus;
  dispatchedParts: number;
  sharedTrip: boolean;
  asks: number;
  maxAsks: number;
  open: boolean;
}): void {
  const { current, target } = input;
  if (input.sharedTrip || !CHANGEABLE.includes(current.mode) || !CHANGEABLE.includes(target.mode)) {
    throw new AppError(
      'TRANSPORT_CHANGE_NOT_ALLOWED',
      409,
      'Only the supplier’s own delivery or its trucks can be swapped; cancel and order again for a courier or a pickup.',
    );
  }
  const shown = input.options.find((o) => sameWay(o, target));
  if (sameWay(current, target) || !shown?.available) {
    throw new AppError(
      'TRANSPORT_INVALID',
      422,
      'Choose another way the supplier offered for this order.',
    );
  }
  if (!['paid', 'confirmed'].includes(input.status) || input.dispatchedParts > 0) {
    throw new AppError(
      'ORDER_INVALID_STATE',
      409,
      'The goods have left or the order is closed: the way they come can no longer change.',
    );
  }
  if (input.open) {
    throw new AppError(
      'TRANSPORT_CHANGE_OPEN',
      409,
      'A change is already waiting for the supplier; withdraw it first.',
    );
  }
  if (input.asks >= input.maxAsks) {
    throw new AppError(
      'TRANSPORT_CHANGE_LIMIT',
      409,
      `A change can be asked at most ${input.maxAsks} times for an order.`,
    );
  }
}

/** A truck class read from a request; anything else (another vehicle) is null. */
export const truckClassOf = (value: string | null | undefined): TruckClass | null =>
  value && (TRUCK_CLASSES as readonly string[]).includes(value) ? (value as TruckClass) : null;
