// Cities' rules (docs/design/cities.md): what a city is, its launch status, and which city a place
// belongs to. Pure; the service and the guard use them, and the tests prove them.
import { CITY_PATTERN, CITY_SLUG, cityKey, type CityStatus } from '@platform/contracts/cities';
import { RESERVED_SLUGS } from '@platform/contracts/content';
import { gstStateList, PLACE_KINDS, type GstStateList } from '@platform/contracts/gst-states';
import { stateMachine } from '@platform/kernel';

export type { CityStatus };

/** A city as the registry holds it (§2). */
export interface CityFacts {
  slug: string;
  name: string;
  stateCode: string;
  status: CityStatus;
  pincodePrefixes: readonly string[];
  /** Other spellings places use ("Bangalore"), matched like the name (M2). */
  aliases?: readonly string[] | undefined;
}

/** A place work or delivery happens at: an address's city and PIN code. */
export interface Place {
  city: string;
  pincode: string;
}

/** §3: planned → live (launch), live ⇄ paused. A city is never removed: rows name it. */
export const CITY_MACHINE = stateMachine<CityStatus>('city', {
  planned: ['live'],
  live: ['paused'],
  paused: ['live'],
});

/** C3: a service area is PIN prefixes of 3 to 6 digits. */
export const PREFIX = /^[1-9]\d{2,5}$/;
/** The most one city holds: the default of `cities.registry.max_pincode_prefixes`. */
export const PREFIXES_MAX = 50;
/** The setting's and the database's hard bound (adaptability.md §7). */
export const PREFIXES_CEILING = 200;

const NAME = new RegExp(CITY_PATTERN);
/** The most other spellings one city holds. */
export const ALIASES_MAX = 10;

/**
 * Why a new or changed city is not acceptable on its own (§2); empty when it is. A new city's state
 * is a state or UT in use in `states` (`tax.gst.states` in force, adaptability.md §4.1); a city's
 * state never changes, so one the list later retires stays on it. `prefixesMax` is
 * `cities.registry.max_pincode_prefixes` in force (R3-31).
 */
export function cityProblems(
  city: Partial<CityFacts>,
  states: GstStateList = gstStateList(),
  prefixesMax = PREFIXES_MAX,
): string[] {
  const problems: string[] = [];
  if (city.slug !== undefined) {
    if (!CITY_SLUG.test(city.slug)) problems.push('slug: lowercase words joined by hyphens');
    else if ((RESERVED_SLUGS as readonly string[]).includes(city.slug))
      problems.push('slug: the site already uses this address');
  }
  if (city.name !== undefined && !NAME.test(city.name))
    problems.push('name: 2 to 80 letters, words joined by a space, a hyphen or a dot');
  if (city.aliases !== undefined) {
    if (city.aliases.length > ALIASES_MAX) problems.push(`aliases: at most ${ALIASES_MAX}`);
    if (city.aliases.some((a) => !NAME.test(a)))
      problems.push('aliases: each spelled like a city name');
  }
  if (
    city.stateCode !== undefined &&
    !(/^\d{2}$/.test(city.stateCode) && states.inUse(city.stateCode, PLACE_KINDS))
  )
    problems.push('stateCode: a two-digit GST state code, e.g. 36');
  if (city.pincodePrefixes !== undefined) {
    if (city.pincodePrefixes.length > prefixesMax)
      problems.push(`pincodePrefixes: at most ${prefixesMax}`);
    if (city.pincodePrefixes.some((p) => !PREFIX.test(p)))
      problems.push('pincodePrefixes: each is 3 to 6 digits, not starting with 0');
    if (overlapping(city.pincodePrefixes, []).length > 0)
      problems.push('pincodePrefixes: one prefix covers another');
  }
  return problems;
}

/**
 * The prefixes of `mine` that cover or are covered by another prefix (of `mine` itself, or of
 * `others`): two cities never claim one PIN code (C3).
 */
export function overlapping(mine: readonly string[], others: readonly string[]): string[] {
  return mine.filter((p, i) =>
    [...mine.filter((_, j) => j !== i), ...others].some((q) => p.startsWith(q) || q.startsWith(p)),
  );
}

/**
 * C3: the city a place is in: the one whose service area holds the PIN code (the longest prefix
 * wins), else the one of the same name whose service area does not exclude it; null when none.
 */
export function cityOfPlace<C extends CityFacts>(
  cities: readonly C[],
  place: { city: string; pincode: string | null },
): C | null {
  let best: { city: C; length: number } | null = null;
  if (place.pincode) {
    for (const city of cities) {
      for (const prefix of city.pincodePrefixes) {
        if (place.pincode.startsWith(prefix) && (!best || prefix.length > best.length))
          best = { city, length: prefix.length };
      }
    }
  }
  if (best) return best.city;
  const key = cityKey(place.city);
  return (
    cities.find((c) => [c.name, ...(c.aliases ?? [])].some((name) => cityKey(name) === key)) ?? null
  );
}

/** C4: where new work may be booked; a city that is planned or paused takes none. */
export const takesWork = (city: Pick<CityFacts, 'status'> | null): boolean =>
  city === null || city.status === 'live';

/** C5: the GSTIN in force for a state is that state's own when its first two digits say so. */
export const isRegistrationFor = (stateCode: string, gstin: unknown): gstin is string =>
  typeof gstin === 'string' && gstin.startsWith(stateCode);
