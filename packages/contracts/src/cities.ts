// City names as the settings hold them and places compare them (docs/design/configuration.md §10
// S4, R2-75): one spelling rule for `commerce.cities.home` and `commerce.samples.next_day_cities`,
// one reading of them for the apps, and one comparison wherever two cities meet ("Bengaluru" is
// " bengaluru"), so core-api, the site and Seller Hub agree on what a city is.
import { z } from 'zod';

/**
 * A city's name as a setting holds it: 2 to 80 characters of letters, words joined by one space, a
 * hyphen or a dot ("Navi Mumbai", "St. Thomas Mount"); no space at either end.
 */
export const CITY_PATTERN = '^(?=.{2,80}$)[A-Za-z]+(?:(?:\\. | |\\.|-)[A-Za-z]+)*\\.?$';

/**
 * A city's slug in the registry (docs/design/cities.md §2): its page at `/<slug>` and the key a
 * staff member's scope names. Lowercase words joined by hyphens, 2 to 40 characters.
 */
export const CITY_SLUG = /^(?=.{2,40}$)[a-z]+(-[a-z]+)*$/;

/** The most cities one staff member's scope names. */
export const STAFF_CITIES_MAX = 50;

/** A city's launch status (cities.md §3): planned (coming soon), live, or paused. */
export const CITY_STATUSES = ['planned', 'live', 'paused'] as const;
export type CityStatus = (typeof CITY_STATUSES)[number];

/** A state's name by its GST code (or an address's letters); the code itself when unknown. */
export { stateName } from './gst-states';

/** The most next-day sample cities the setting holds. */
export const NEXT_DAY_CITIES_MAX = 20;

/** A city as places compare it: trimmed, single spaces, lower case. */
export const cityKey = (city: string): string => city.trim().replace(/\s+/g, ' ').toLowerCase();

export const sameCity = (a: string, b: string): boolean => cityKey(a) === cityKey(b);

/** The city in `list` that is `city`, spelled as the list has it; none when absent. */
export const findCity = (
  list: readonly string[],
  city: string | null | undefined,
): string | undefined => (city == null ? undefined : list.find((c) => sameCity(c, city)));

/** True when `list` names `city`. */
export const hasCity = (list: readonly string[], city: string): boolean =>
  findCity(list, city) !== undefined;

// A reader takes what the registry could have saved and a little more (a stray space), so nothing
// the console accepts is dropped; anything else is the shipped value's business.
const CityValue = z.string().trim().min(2).max(80);

/** `commerce.cities.home` in a public settings answer; null when missing or unusable. */
export function homeCityOf(value: unknown): string | null {
  const parsed = CityValue.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/**
 * `commerce.samples.next_day_cities` in a public settings answer: one to 20 cities; null when
 * missing or unusable (an empty list included: the registry refuses one, so none is ever served).
 */
export function nextDayCitiesOf(value: unknown): string[] | null {
  const parsed = z.array(CityValue).min(1).max(NEXT_DAY_CITIES_MAX).safeParse(value);
  return parsed.success ? parsed.data : null;
}
