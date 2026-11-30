// The city registry's forms in Ops (docs/design/cities.md §4.4): what a form sends core-api, read
// and checked first, and how a city's readiness reads. Pure, so tested without core-api.
import { CITY_SLUG, stateName } from '@platform/contracts/cities';
import {
  gstStateList,
  gstStatesOf,
  PLACE_KINDS,
  type GstStateList,
} from '@platform/contracts/gst-states';

const PREFIX = /^[1-9]\d{2,5}$/;

/** PIN prefixes from a text field: separated by commas, spaces or new lines; each once. */
export function prefixesFrom(text: string): string[] | null {
  const parts = text
    .split(/[\s,]+/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length > 50 || parts.some((p) => !PREFIX.test(p))) return null;
  return [...new Set(parts)];
}

export type CityForm =
  | {
      ok: true;
      body: { slug: string; name: string; stateCode: string; pincodePrefixes: string[] };
    }
  | { ok: false };

/**
 * `tax.gst.states` in force from the public settings (adaptability.md §4.1), or the shipped list
 * when core-api did not answer one.
 */
export const statesFrom = (values: Record<string, unknown>): GstStateList =>
  gstStateList(gstStatesOf(values['tax.gst.states']) ?? undefined);

/** A new city as the form gives it; refused before core-api when malformed. */
export function readNewCity(
  form: {
    slug: string;
    name: string;
    stateCode: string;
    prefixes: string;
  },
  states: GstStateList = gstStateList(),
): CityForm {
  const pincodePrefixes = prefixesFrom(form.prefixes);
  const name = form.name.trim();
  if (
    !CITY_SLUG.test(form.slug) ||
    name.length < 2 ||
    name.length > 80 ||
    !/^\d{2}$/.test(form.stateCode) ||
    !states.inUse(form.stateCode, PLACE_KINDS) ||
    !pincodePrefixes
  ) {
    return { ok: false };
  }
  return { ok: true, body: { slug: form.slug, name, stateCode: form.stateCode, pincodePrefixes } };
}

/** The states a city may be in (states and UTs in use), by name, for the form's list. */
export const stateOptions = (states: GstStateList = gstStateList()) =>
  states
    .inUseOf(PLACE_KINDS)
    .map(({ code, name }) => ({ value: code, label: `${name} (${code})` }))
    .sort((a, b) => a.label.localeCompare(b.label));

/** The shipped list's options, for a page that has no public settings at hand. */
export const STATE_OPTIONS = stateOptions();

export type CityStatus = 'planned' | 'live' | 'paused';

/** A city's status as a badge. */
export const STATUS_BADGE: Record<
  CityStatus,
  { label: string; tone: 'success' | 'info' | 'warning' }
> = {
  live: { label: 'Live', tone: 'success' },
  planned: { label: 'Coming soon', tone: 'info' },
  paused: { label: 'Paused', tone: 'warning' },
};

/** What a city still needs before it can launch (C5) or take priced work (C8). */
export function readinessGaps(r: {
  city: { status: CityStatus; stateCode: string; pincodePrefixes: string[] };
  registration: { gstin: string } | null;
  packages: number | null;
}): string[] {
  const gaps: string[] = [];
  if (!r.registration) gaps.push(`No GSTIN registered in ${stateName(r.city.stateCode)}`);
  if (r.city.pincodePrefixes.length === 0) gaps.push('No PIN prefixes: places match by name only');
  if (r.packages === 0) gaps.push('No packages priced here yet');
  return gaps;
}

/** What saving a person's cities did (cities.md C7), in words for the toast. */
export function citiesMessage(scope: { allCities: boolean; cities: string[]; pending: boolean }) {
  if (scope.pending) return 'Asked: a second admin approves every city for this person.';
  if (scope.allCities) return 'Cities saved: every city.';
  return `Cities saved: ${scope.cities.join(', ')}. Their queues follow within about a minute.`;
}
