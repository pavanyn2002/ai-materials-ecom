// Vehicle suitability (docs/design/handover.md V6–V8; plan TD-19), pure: whether a vehicle
// carries a consignment's load (weight, volume and its longest piece, not weight alone), whether
// it reaches the site, whether the load can be handled off it, and what a policy makes of that.
// Missing facts are never taken as a fit: they ask for a review.
import {
  vehicleFor,
  vehicleRank,
  VEHICLE_CLASSES,
  type Load,
  type VehicleCapacity,
  type VehicleClass,
} from '../logistics';
import type { SiteFacts } from './fulfilment-rules';

/** `off`: not checked; `warn`: shown and recorded; `refuse`: a known misfit is refused. */
export const VEHICLE_POLICIES = ['off', 'warn', 'refuse'] as const;
export type VehiclePolicy = (typeof VEHICLE_POLICIES)[number];

export const VEHICLE_STATUSES = ['fits', 'review', 'unsuitable'] as const;
export type VehicleStatus = (typeof VEHICLE_STATUSES)[number];

/** Facts missing or a load to handle with care: a person must look (review). */
const REVIEW_REASONS = [
  /** No packed weight or size for some goods. */
  'load_unknown',
  /** The site has not said which vehicle reaches it. */
  'site_not_stated',
  /** A piece heavier than people carry by hand: a crew or equipment to unload. */
  'heavy_piece',
  /** A piece too long to carry up stairs, with storeys to climb. */
  'long_piece_stairs',
] as const;
/** Known misfits. */
const UNSUITABLE_REASONS = [
  /** No vehicle available carries it in one load: it goes in parts. */
  'no_vehicle_carries',
  /** The vehicle it needs is larger than the largest that reaches the site. */
  'site_too_small',
  /** The vehicle named is smaller than the load needs. */
  'vehicle_too_small',
  /** The vehicle named is larger than the site takes. */
  'vehicle_too_large_for_site',
] as const;
export const VEHICLE_REASONS = [...REVIEW_REASONS, ...UNSUITABLE_REASONS] as const;
export type VehicleReason = (typeof VEHICLE_REASONS)[number];

/** Shipped defaults of the handling limits, owner to confirm (vehicle-settings.ts). */
export const HAND_PIECE_KG = 50;
export const STAIRS_LENGTH_MM = 3_000;

export interface HandlingLimits {
  /** The heaviest piece people unload by hand. */
  handPieceKg: number;
  /** The longest piece carried up a staircase. */
  stairsLengthMm: number;
}

/** A consignment's vehicle check, as shown and as frozen (JSON-safe). */
export interface VehicleCheck {
  status: VehicleStatus;
  /** The smallest available vehicle that carries the load; null when unknown or none does. */
  needed: VehicleClass | null;
  /** The vehicle going: the carrier's, the one the seller names, the buyer's own. */
  vehicle: VehicleClass | null;
  /** The largest vehicle that reaches the site; null when not stated or collected. */
  siteLargest: VehicleClass | null;
  load: Load | null;
  reasons: VehicleReason[];
}

const larger = (a: VehicleClass, b: VehicleClass) => vehicleRank(a) > vehicleRank(b);

/**
 * V6: the check. `collected`: the buyer collects at the counter, so the site plays no part.
 * `site` is the site's facts; null when it has none.
 */
export function checkVehicle(input: {
  load: Load | null;
  capacities: readonly VehicleCapacity[];
  site: Pick<SiteFacts, 'largestVehicle' | 'floor' | 'lift'> | null;
  vehicle: VehicleClass | null;
  collected: boolean;
  limits: HandlingLimits;
}): VehicleCheck {
  const { load, capacities, vehicle, collected, limits } = input;
  const site = collected ? null : input.site;
  const reasons = new Set<VehicleReason>();
  const needed = load ? vehicleFor(load, capacities) : null;
  if (!load) reasons.add('load_unknown');
  else if (!needed) reasons.add('no_vehicle_carries');
  if (!collected && !site) reasons.add('site_not_stated');
  if (load && load.heaviestPieceGrams > limits.handPieceKg * 1_000) reasons.add('heavy_piece');
  const climbs = site ? (site.lift === 'goods' ? 0 : Math.abs(site.floor)) : 0;
  if (load && climbs > 0 && load.longestMm > limits.stairsLengthMm) {
    reasons.add('long_piece_stairs');
  }
  if (site && needed && larger(needed, site.largestVehicle)) reasons.add('site_too_small');
  if (vehicle && needed && larger(needed, vehicle)) reasons.add('vehicle_too_small');
  if (vehicle && site && larger(vehicle, site.largestVehicle)) {
    reasons.add('vehicle_too_large_for_site');
  }
  const listed = VEHICLE_REASONS.filter((r) => reasons.has(r));
  const status: VehicleStatus = listed.some((r) =>
    (UNSUITABLE_REASONS as readonly string[]).includes(r),
  )
    ? 'unsuitable'
    : listed.length > 0
      ? 'review'
      : 'fits';
  return {
    status,
    needed,
    vehicle,
    siteLargest: site?.largestVehicle ?? null,
    load,
    reasons: listed,
  };
}

/**
 * V7, V8: what a policy makes of a check. `pass`: go ahead; `confirm`: only once a person says
 * they reviewed it; `refuse`: not with this vehicle or load. `warn` never stops anything.
 */
export function vehicleVerdict(
  check: Pick<VehicleCheck, 'status'>,
  policy: VehiclePolicy,
): 'pass' | 'confirm' | 'refuse' {
  if (policy !== 'refuse' || check.status === 'fits') return 'pass';
  return check.status === 'unsuitable' ? 'refuse' : 'confirm';
}

/** A vehicle class read from a request; anything else is null. */
export const vehicleClassOf = (value: string | null | undefined): VehicleClass | null =>
  value && (VEHICLE_CLASSES as readonly string[]).includes(value) ? (value as VehicleClass) : null;
