// Shared transport (docs/design/shared-transport.md S4–S9, S12; plan TD-24), pure: which
// consignments may share one vehicle (compatible loads, capacity, timing, the pickup order and
// windows), the trip's freight and its shares by a disclosed rule summing exactly, each share's
// GST, and a stop's and a trip's status from their orders. Every number is a setting
// (shared-transport-settings.ts); these take them as given.
import { AppError } from '@platform/kernel';
import {
  vehicleFor,
  vehicleRank,
  type Load,
  type VehicleCapacity,
  type VehicleClass,
} from '../logistics';
import type { OrderStatus } from './rules';

/** S9: how the trip's freight is shared among its stops. */
export const ALLOCATION_RULES = ['weight', 'volume', 'value', 'equal'] as const;
export type AllocationRule = (typeof ALLOCATION_RULES)[number];

/** Why a trip is not offered, in the order they are told. */
export const TRIP_REASONS = [
  /** A supplier's origin is outside the site's city: it travels apart (S4). */
  'pickup_out_of_city',
  /** Fewer than two opted-in suppliers' consignments to share (S4). */
  'too_few_suppliers',
  /** More stops than one trip takes (S4). */
  'too_many_stops',
  /** Some goods have no packed size or weight (S5). */
  'load_unknown',
  /** No vehicle allowed carries it all within its fill (S5). */
  'over_capacity',
  /** The vehicle it needs is larger than reaches the site (S5). */
  'site_too_small',
  /** One stop would wait too long for the slowest (S6). */
  'timing',
  /** The stops' windows do not fit in the day (S7). */
  'windows',
  /** The carrier does not serve the trip (S8). */
  'not_serviceable',
  /** Sharing does not save enough (S8). */
  'no_saving',
  /** A stop's share would be above its own freight (S8). */
  'share_over_own',
] as const;
export type TripReason = (typeof TRIP_REASONS)[number];

/** §4: where a stop stands, read from its order and its own shipment. */
export const STOP_STATUSES = [
  'awaiting_acceptance',
  'booked',
  'off_trip',
  'collected',
  'delivered',
  'cancelled',
] as const;
export type StopStatus = (typeof STOP_STATUSES)[number];
export const TRIP_STATUSES = ['planned', 'under_way', 'done', 'cancelled'] as const;
export type TripStatus = (typeof TRIP_STATUSES)[number];

/** Each setting's value, as the rules take them. */
export interface TripRules {
  maxStops: number;
  fillBps: number;
  maxVehicle: VehicleClass;
  maxWaitDays: number;
  startHour: number;
  endHour: number;
  stopMinutes: number;
  stopChargePaise: bigint;
  minSavingBps: number;
  allocation: AllocationRule;
}

/** Shipped defaults, owner to confirm (shared-transport.md §5). */
export const DEFAULT_TRIP_RULES: TripRules = {
  maxStops: 4,
  fillBps: 9_000,
  maxVehicle: 'truck',
  maxWaitDays: 2,
  startHour: 9,
  endHour: 17,
  stopMinutes: 60,
  stopChargePaise: 15_000n,
  minSavingBps: 500,
  allocation: 'weight',
};

const sorted = (reasons: ReadonlySet<TripReason>): TripReason[] =>
  TRIP_REASONS.filter((r) => reasons.has(r));

/**
 * S9: `total` shared by `bases` in whole paise by the largest remainder: each takes the floor of
 * its exact share; the paise left go one each to the largest remainders, ties to the earlier.
 * The shares add up to `total` exactly. All bases zero: shared equally.
 */
export function allocate(total: bigint, bases: readonly bigint[]): bigint[] {
  if (bases.length === 0) throw new AppError('ALLOCATION_INVALID', 422, 'Nothing to share among.');
  if (total < 0n || bases.some((b) => b < 0n)) {
    throw new AppError('ALLOCATION_INVALID', 422, 'A share is never negative.');
  }
  const sum = bases.reduce((a, b) => a + b, 0n);
  const used = sum === 0n ? bases.map(() => 1n) : bases;
  const all = sum === 0n ? BigInt(bases.length) : sum;
  const shares = used.map((b) => (total * b) / all);
  const remainders = used.map((b, i) => ({ i, r: (total * b) % all }));
  let left = total - shares.reduce((a, b) => a + b, 0n);
  remainders.sort((a, b) => (a.r === b.r ? a.i - b.i : a.r > b.r ? -1 : 1));
  for (const { i } of remainders) {
    if (left === 0n) break;
    shares[i] = shares[i]! + 1n;
    left -= 1n;
  }
  return shares;
}

/** S9: a share's GST, half-up at freight's rate. */
export const shareGst = (sharePaise: bigint, gstRateBps: number): bigint =>
  (sharePaise * BigInt(gstRateBps) + 5_000n) / 10_000n;

/** S5: the stops' loads as one: weights and volumes added, the longest and heaviest piece. */
export function combineLoads(loads: readonly Load[]): Load {
  return {
    weightGrams: loads.reduce((sum, l) => sum + l.weightGrams, 0),
    volumeLitres: loads.reduce((sum, l) => sum + l.volumeLitres, 0),
    longestMm: Math.max(0, ...loads.map((l) => l.longestMm)),
    heaviestPieceGrams: Math.max(0, ...loads.map((l) => l.heaviestPieceGrams)),
  };
}

/**
 * S5: the smallest available vehicle, no larger than the largest allowed, that carries the load
 * within `fillBps` of its weight and volume and its longest piece outright; null when none does.
 */
export function tripVehicle(
  load: Load,
  capacities: readonly VehicleCapacity[],
  fillBps: number,
  maxVehicle: VehicleClass,
): VehicleClass | null {
  const filled = capacities
    .filter((c) => vehicleRank(c.vehicle) <= vehicleRank(maxVehicle))
    .map((c) => ({
      ...c,
      maxKg: (c.maxKg * fillBps) / 10_000,
      maxLitres: (c.maxLitres * fillBps) / 10_000,
    }));
  return vehicleFor(load, filled);
}

/** A PIN code's distance from another, as numbers: a proxy for the road (§7 item 4). */
const pinDistance = (a: string, b: string) => Math.abs(Number(a) - Number(b));

/** S7: the stops furthest from the site first, ties by their key (supplier and origin). */
export function orderStops<T extends { key: string; pincode: string }>(
  stops: readonly T[],
  sitePincode: string,
): T[] {
  return [...stops].sort(
    (a, b) =>
      pinDistance(b.pincode, sitePincode) - pinDistance(a.pincode, sitePincode) ||
      a.key.localeCompare(b.key),
  );
}

const MINUTES_PER_DAY = 24 * 60;
/** Minutes past midnight as HH:MM. */
export const hhmm = (minutes: number): string =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
/** HH:MM as minutes past midnight; null when it is not one. */
export const minutesOf = (value: string): number | null => {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
};

/** S7: each stop's window in turn from the first hour, all ending by the last; null if not. */
export function windowsFor(
  count: number,
  startHour: number,
  stopMinutes: number,
  endHour: number,
): { from: string; to: string }[] | null {
  const start = startHour * 60;
  const end = Math.min(endHour * 60, MINUTES_PER_DAY - 1);
  if (count < 1 || stopMinutes < 1 || start + count * stopMinutes > end) return null;
  return Array.from({ length: count }, (_, i) => ({
    from: hhmm(start + i * stopMinutes),
    to: hhmm(start + (i + 1) * stopMinutes),
  }));
}

/** S12: Ops' windows in their order: each a window, the next starting no earlier than it ends. */
export function windowsInOrder(windows: readonly { from: string; to: string }[]): boolean {
  let last = -1;
  for (const w of windows) {
    const [from, to] = [minutesOf(w.from), minutesOf(w.to)];
    if (from === null || to === null || from >= to || from < last) return false;
    last = to;
  }
  return true;
}

/** A consignment that may share: a platform delivery of an opted-in supplier's goods (S4). */
export interface StopCandidate {
  /** Its consignment's key (supplier and origin). */
  key: string;
  sellerOrgId: string;
  locationId: string;
  /** Its origin's city and PIN code. */
  city: string;
  pincode: string;
  /** TD-19's load; null when some goods have no packed size. */
  load: Load | null;
  leadDays: number;
  /** The goods' value with GST (the `value` basis). */
  valuePaise: bigint;
  /** Its own freight before GST, carried apart: the carrier's rate and the margin. */
  ownFreightPaise: bigint;
}

export interface ShapedStop extends StopCandidate {
  load: Load;
  seq: number;
  windowFrom: string;
  windowTo: string;
}

export interface TripShape {
  stops: ShapedStop[];
  load: Load;
  vehicle: VehicleClass;
  /** The slowest stop's lead days: the trip leaves when it is ready (S6). */
  leadDays: number;
}

export type Shaped = { ok: true; shape: TripShape } | { ok: false; reasons: TripReason[] };

/** S4–S7: whether the candidates make one trip to the site, and in what order; else why not. */
export function shapeTrip(input: {
  candidates: readonly StopCandidate[];
  site: { city: string; pincode: string; largestVehicle: VehicleClass | null };
  capacities: readonly VehicleCapacity[];
  rules: TripRules;
  /** Whether two cities are one (contracts' `sameCity`); exact names by default. */
  sameCity?: ((a: string, b: string) => boolean) | undefined;
}): Shaped {
  const { site, rules } = input;
  const same = input.sameCity ?? ((a, b) => a.trim().toLowerCase() === b.trim().toLowerCase());
  const reasons = new Set<TripReason>();
  const inCity = input.candidates.filter((c) => same(c.city, site.city));
  if (inCity.length < input.candidates.length) reasons.add('pickup_out_of_city');
  if (inCity.length < 2) {
    reasons.add('too_few_suppliers');
    return { ok: false, reasons: sorted(reasons) };
  }
  if (inCity.length > rules.maxStops) reasons.add('too_many_stops');
  const loads = inCity.map((c) => c.load);
  let vehicle: VehicleClass | null = null;
  let load: Load | null = null;
  if (loads.some((l) => l === null)) {
    reasons.add('load_unknown');
  } else {
    load = combineLoads(loads as Load[]);
    vehicle = tripVehicle(load, input.capacities, rules.fillBps, rules.maxVehicle);
    if (!vehicle) reasons.add('over_capacity');
    else if (site.largestVehicle && vehicleRank(vehicle) > vehicleRank(site.largestVehicle)) {
      reasons.add('site_too_small');
    }
  }
  const leads = inCity.map((c) => c.leadDays);
  const leadDays = Math.max(...leads);
  if (leadDays - Math.min(...leads) > rules.maxWaitDays) reasons.add('timing');
  const windows = windowsFor(inCity.length, rules.startHour, rules.stopMinutes, rules.endHour);
  if (!windows) reasons.add('windows');
  // Out-of-city origins travel apart; anything else refuses the trip.
  const blocking = [...reasons].filter((r) => r !== 'pickup_out_of_city');
  if (blocking.length > 0 || !vehicle || !load || !windows) {
    return { ok: false, reasons: sorted(reasons) };
  }
  const stops = orderStops(inCity, site.pincode).map((c, i): ShapedStop => ({
    ...c,
    load: c.load!,
    seq: i + 1,
    windowFrom: windows[i]!.from,
    windowTo: windows[i]!.to,
  }));
  return { ok: true, shape: { stops, load, vehicle, leadDays } };
}

/** S9: a stop's part of the basis under a rule. */
export function basisOf(stop: ShapedStop, rule: AllocationRule): bigint {
  switch (rule) {
    case 'weight':
      return BigInt(stop.load.weightGrams);
    case 'volume':
      return BigInt(stop.load.volumeLitres);
    case 'value':
      return stop.valuePaise;
    case 'equal':
      return 1n;
  }
}

export interface StopShare {
  key: string;
  basis: bigint;
  sharePaise: bigint;
  shareGstPaise: bigint;
  ownFreightPaise: bigint;
}

export interface TripPrice {
  /** The trip's freight before GST: the carrier's for the combined load and the further stops. */
  freightPaise: bigint;
  gstRateBps: number;
  /** The shares' GST together. */
  gstPaise: bigint;
  /** The stops' own freights together, before GST. */
  ownFreightPaise: bigint;
  savingPaise: bigint;
  /** In the stops' order. */
  shares: StopShare[];
}

export type Priced = { ok: true; price: TripPrice } | { ok: false; reasons: TripReason[] };

/**
 * S8, S9: the trip's freight (the carrier's carriage for the combined load, plus a charge for
 * each further stop), offered only when it saves enough and nobody's share is above their own.
 */
export function priceTrip(input: {
  shape: TripShape;
  carriagePaise: bigint;
  gstRateBps: number;
  rules: TripRules;
}): Priced {
  const { shape, rules } = input;
  const freightPaise = input.carriagePaise + rules.stopChargePaise * BigInt(shape.stops.length - 1);
  const ownFreightPaise = shape.stops.reduce((sum, s) => sum + s.ownFreightPaise, 0n);
  if (freightPaise * 10_000n > ownFreightPaise * BigInt(10_000 - rules.minSavingBps)) {
    return { ok: false, reasons: ['no_saving'] };
  }
  const bases = shape.stops.map((s) => basisOf(s, rules.allocation));
  const amounts = allocate(freightPaise, bases);
  const shares = shape.stops.map((s, i): StopShare => ({
    key: s.key,
    basis: bases[i]!,
    sharePaise: amounts[i]!,
    shareGstPaise: shareGst(amounts[i]!, input.gstRateBps),
    ownFreightPaise: s.ownFreightPaise,
  }));
  if (shares.some((s) => s.sharePaise > s.ownFreightPaise)) {
    return { ok: false, reasons: ['share_over_own'] };
  }
  return {
    ok: true,
    price: {
      freightPaise,
      gstRateBps: input.gstRateBps,
      gstPaise: shares.reduce((sum, s) => sum + s.shareGstPaise, 0n),
      ownFreightPaise,
      savingPaise: ownFreightPaise - freightPaise,
      shares,
    },
  };
}

/** Orders delivered, whatever came after (a claim, a return, a refund after delivery). */
const DELIVERED: readonly OrderStatus[] = ['delivered', 'claimed', 'released', 'returning'];

/** §4: a stop from its order and its own shipment's pickup day. */
export function stopStatus(
  order: { status: OrderStatus; cancelReason: string | null },
  shipmentPickupDate: string | null,
  tripPickupDate: string,
): StopStatus {
  const { status } = order;
  if (status === 'cancelled') return 'cancelled';
  if (status === 'refunding' || status === 'refunded') {
    return order.cancelReason !== null ? 'cancelled' : 'delivered';
  }
  if (DELIVERED.includes(status)) return 'delivered';
  if (status === 'dispatched') return 'collected';
  if (status === 'confirmed') {
    return shipmentPickupDate !== null && shipmentPickupDate !== tripPickupDate
      ? 'off_trip'
      : 'booked';
  }
  return 'awaiting_acceptance';
}

/** §4: a trip from its stops. */
export function tripStatus(stops: readonly StopStatus[]): TripStatus {
  const live = stops.filter((s) => s !== 'cancelled');
  if (live.length === 0) return 'cancelled';
  if (live.every((s) => s === 'delivered')) return 'done';
  if (live.some((s) => s === 'collected' || s === 'delivered')) return 'under_way';
  return 'planned';
}

/** S12: Ops reorder only while no stop has left. */
export const underWay = (stops: readonly StopStatus[]): boolean =>
  stops.some((s) => s === 'collected' || s === 'delivered');
