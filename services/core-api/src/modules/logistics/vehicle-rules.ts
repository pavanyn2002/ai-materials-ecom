// Vehicles by size as well as weight (docs/design/handover.md V1–V5; plan TD-19), pure: each
// class's capacity (weight, volume and the longest piece it carries), a consignment's load from
// its parcels, and the smallest vehicle that carries it. pickup-otp.md P7's weight bands still pick
// the carrier's vehicle by weight; the load's size may call for a larger one.
import { VEHICLE_CLASSES, type VehicleClass } from './pickup-rules';
import type { Units } from './rules';

/** What one vehicle of a class carries; a class not available is never chosen. */
export interface VehicleCapacity {
  vehicle: VehicleClass;
  maxKg: number;
  maxLitres: number;
  /** The longest piece it carries, tailboard closed. */
  maxLengthMm: number;
  available: boolean;
}

/**
 * Shipped defaults, owner to confirm (handover.md §6): a scooter's crate, an auto's load bed, a
 * Tata Ace, a Bolero pickup and a 22-foot open truck.
 */
export const DEFAULT_VEHICLE_CAPACITIES: readonly VehicleCapacity[] = [
  { vehicle: 'two_wheeler', maxKg: 20, maxLitres: 80, maxLengthMm: 900, available: true },
  { vehicle: 'three_wheeler', maxKg: 500, maxLitres: 1_500, maxLengthMm: 1_800, available: true },
  { vehicle: 'mini_truck', maxKg: 1_000, maxLitres: 3_500, maxLengthMm: 2_400, available: true },
  { vehicle: 'pickup_truck', maxKg: 1_700, maxLitres: 6_000, maxLengthMm: 2_900, available: true },
  { vehicle: 'truck', maxKg: 9_000, maxLitres: 30_000, maxLengthMm: 6_700, available: true },
];
/** The bounds a capacity may be set within. */
export const CAPACITY_MAX_KG = 50_000;
export const CAPACITY_MAX_LITRES = 200_000;
export const CAPACITY_MAX_LENGTH_MM = 20_000;

/** A consignment as a vehicle sees it. */
export interface Load {
  weightGrams: number;
  /** Packed volume, whole litres rounded up. */
  volumeLitres: number;
  /** The longest side of any one piece. */
  longestMm: number;
  /** The heaviest single piece. */
  heaviestPieceGrams: number;
}

const MM3_PER_LITRE = 1_000_000;

/** V3: a consignment's load from its parcels (each unit one packed piece); null when none. */
export function loadOf(parcels: readonly Units[]): Load | null {
  const pieces = parcels.filter((p) => p.count > 0);
  if (pieces.length === 0) return null;
  const mm3 = pieces.reduce((sum, p) => sum + p.count * p.lengthMm * p.widthMm * p.heightMm, 0);
  return {
    weightGrams: pieces.reduce((sum, p) => sum + p.count * p.weightGrams, 0),
    volumeLitres: Math.ceil(mm3 / MM3_PER_LITRE),
    longestMm: Math.max(...pieces.map((p) => Math.max(p.lengthMm, p.widthMm, p.heightMm))),
    heaviestPieceGrams: Math.max(...pieces.map((p) => p.weightGrams)),
  };
}

export const CARRY_LIMITS = ['weight', 'volume', 'length'] as const;
export type CarryLimit = (typeof CARRY_LIMITS)[number];

/** The limits of one vehicle a load goes over. */
export function limitsExceeded(load: Load, capacity: VehicleCapacity): CarryLimit[] {
  const over: CarryLimit[] = [];
  if (load.weightGrams > capacity.maxKg * 1_000) over.push('weight');
  if (load.volumeLitres > capacity.maxLitres) over.push('volume');
  if (load.longestMm > capacity.maxLengthMm) over.push('length');
  return over;
}

export const vehicleRank = (vehicle: VehicleClass): number => VEHICLE_CLASSES.indexOf(vehicle);

export const largerVehicle = (a: VehicleClass, b: VehicleClass): VehicleClass =>
  vehicleRank(a) >= vehicleRank(b) ? a : b;

/**
 * V4: the smallest available vehicle within every limit in `by`; null when none carries it (it
 * goes in parts, or someone decides).
 */
export function vehicleFor(
  load: Load,
  capacities: readonly VehicleCapacity[],
  by: readonly CarryLimit[] = CARRY_LIMITS,
): VehicleClass | null {
  const sorted = [...capacities]
    .filter((c) => c.available)
    .sort((a, b) => vehicleRank(a.vehicle) - vehicleRank(b.vehicle));
  const fits = sorted.find((c) => limitsExceeded(load, c).every((limit) => !by.includes(limit)));
  return fits?.vehicle ?? null;
}

/** The largest available class; null when none is. */
export function largestAvailable(capacities: readonly VehicleCapacity[]): VehicleClass | null {
  const available = capacities.filter((c) => c.available).map((c) => c.vehicle);
  return available.length === 0 ? null : available.reduce(largerVehicle);
}

/** What is wrong with a list of capacities, in words; empty when it holds. */
export function capacitiesProblems(capacities: readonly VehicleCapacity[]): string[] {
  const problems: string[] = [];
  const known = new Set<string>(VEHICLE_CLASSES);
  for (const c of capacities) {
    if (!known.has(c.vehicle)) problems.push(`${c.vehicle} is not a vehicle class`);
  }
  const ranked = [...capacities]
    .filter((c) => known.has(c.vehicle) && c.available)
    .sort((a, b) => vehicleRank(a.vehicle) - vehicleRank(b.vehicle));
  for (let i = 1; i < ranked.length; i += 1) {
    const [smaller, larger] = [ranked[i - 1]!, ranked[i]!];
    if (larger.maxKg < smaller.maxKg || larger.maxLitres < smaller.maxLitres) {
      problems.push(`a ${larger.vehicle} carries no less than a ${smaller.vehicle}`);
    }
  }
  return problems;
}

/**
 * The register's records as capacities: a class left out, or a value that does not hold, is
 * not available (fail closed: nothing is chosen that nobody described).
 */
export function capacitiesOf(
  records: readonly Readonly<Record<string, string | number | boolean | undefined>>[],
): VehicleCapacity[] {
  const known = new Set<string>(VEHICLE_CLASSES);
  return records.flatMap((r) => {
    const vehicle = r['vehicle'];
    const [maxKg, maxLitres, maxLengthMm] = [r['maxKg'], r['maxLitres'], r['maxLengthMm']];
    if (typeof vehicle !== 'string' || !known.has(vehicle)) return [];
    if (![maxKg, maxLitres, maxLengthMm].every((n) => typeof n === 'number' && n > 0)) return [];
    return [
      {
        vehicle: vehicle as VehicleClass,
        maxKg: maxKg as number,
        maxLitres: maxLitres as number,
        maxLengthMm: maxLengthMm as number,
        available: r['available'] !== false,
      },
    ];
  });
}
